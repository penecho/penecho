"use strict";
require("../helpers/safety.js");
// Orchestrator (PE-613): Works that run at the same time on one Line, PenEcho's functions for the orchestrator, and its agent's pass.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const F = require("../../modules/projects/format.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");
const Knowledge = require("../../modules/projects/knowledge.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-orchestrator-test-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label, ms = 10000) {
  const start = Date.now();
  for (;;) { const value = await check(); if (value) return value; if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`); await wait(25); }
}
// Runs inside the stand-in orchestrator process, through its normal agent HTTP endpoint.
async function coordinateDiscussion() {
  const call = async (op, args = {}) => {
    const response = await fetch(process.env.PENECHO_ORCH_URL, { method:"POST",
      headers:{ "content-type":"application/json", "x-penecho-pass":process.env.PENECHO_ORCH_PASS },
      body:JSON.stringify({ do:op, ...args }) });
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    return data;
  };
  const { agents } = await call("agents");
  const first = agents.find(a => a.name === "Fake fast"), second = agents.find(a => a.name === "Other careful");
  const one = await call("create-line", { task:"fixture-answer delay=300: choose A", agent:first.id, kind:"research" });
  const line = one.line;
  const two = await call("add-task", { line, task:"fixture-answer delay=100: choose B", agent:second.id, kind:"research", parallel:true });
  if (!two.parallel) throw Error("The participants did not overlap.");
  const wait = async () => {
    const settled = await call("wait", { lines:[line], seconds:10 });
    if (!settled.done || settled.lines[0].status !== "done") throw Error("Discussion did not finish.");
  };
  await wait();
  const opinions = [];
  for (const assignment of [one, two]) {
    const reply = await call("work", { line, work:assignment.work });
    opinions.push(reply.result);
    await call("rate", { line, work:assignment.work, score:4, note:"Independent opinion" });
  }
  const synthesis = await call("add-task", { line, agent:first.id, kind:"chat",
    task:"fixture-answer Compare both saved opinions. " + opinions.join("\n") });
  await wait();
  const report = await call("work", { line, work:synthesis.work });
  await call("rate", { line, work:synthesis.work, score:5, note:"Compared both opinions" });
  return "Discussion complete. " + report.result;
}
// A stand-in agent like Claude Code. It keeps each run's prompt, folder and orchestrator env, and takes its time when told "slow".
const agentScript = path.join(temp, "agent.js"), runsLog = path.join(temp, "runs.jsonl");
fs.writeFileSync(agentScript, `
const fs = require("fs");
const say = o => console.log(JSON.stringify(o));
const coordinate = ${coordinateDiscussion.toString()};
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const request = prompt.split("<request>\\n")[1]?.split("\\n</request>")[0] || prompt;
  fs.appendFileSync(${JSON.stringify(runsLog)}, JSON.stringify({ prompt, request, line:process.env.PENECHO_LINE, at:Date.now(), url:process.env.PENECHO_ORCH_URL || "", pass:process.env.PENECHO_ORCH_PASS || "", network:process.argv.includes("--network") }) + "\\n");
  say({ type:"system", subtype:"init", session_id:"s-" + Math.random().toString(36).slice(2) });
  const finish = async () => {
    if (request.includes("fixture-fail")) { process.stderr.write("Fixture participant failed"); process.exit(1); }
    const text = process.env.PENECHO_ORCH_PASS && request.includes("fixture-roundtable") ? await coordinate() : request.includes("fixture-answer") ? "Answer: " + request : "Finished the work.";
    say({ type:"assistant", message:{ content:[{ type:"text", text }] } }); say({ type:"result", subtype:"success", is_error:false, result:text }); process.exit(0);
  };
  setTimeout(() => finish().catch(error => { console.error(error.message); process.exit(1); }), Number(/delay=(\\d+)/.exec(request)?.[1]) || (/slow/i.test(request) ? 250 : 15));
});
`);
const runs = () => { try { return fs.readFileSync(runsLog, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); } catch { return []; } };
function fakeAgents() {
  const one = id => ({ name:id, mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }), command:(launch, { network } = {}) => ({ command:launch.command, args:[...launch.prefixArgs, ...(network ? ["--network"] : [])] }) });
  return createAgents({ env:{ PATH:"" }, extra:{ fake:one("Fake"), other:one("Other") } });
}
let counter = 0;
function setup() {
  const directory = path.join(temp, `state-${++counter}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({ directory, agents:fakeAgents(), serviceOptions:{ autoWatch:false }, authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let s = ""; req.on("data", d => s += d).on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } }); }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); } });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"Demo", docsPath:path.join(temp, `docs-${counter}`) });
  project.defaultAgent = "fake";
  const fast = service.presets.add({ agent:"fake", name:"Fake fast" }), other = service.presets.add({ agent:"other", name:"Other careful" });
  return { lines, service, orchestrator, project, fast, other };
}
const lineDoc = (service, project, slug) => F.parseLine(service.readDoc(project, slug));

test("orchestrator reads one current Task without rebuilding the project and still resolves a code", async t => {
  const { lines, service, orchestrator, project } = setup();
  t.after(()=>lines.close());
  service.writeDoc(project,"example",F.initialLine({ id:"DE-901", title:"Single", status:"done", steps:[F.askStep({ words:"Test" })] }));
  const spy = t.mock.method(service,"stateOf");
  assert.equal((await orchestrator.call(project,{do:"line",line:"example"})).title,"Single");
  assert.equal(spy.mock.callCount(),0);
  assert.equal((await orchestrator.call(project,{do:"line",line:"DE-901"})).line,"example");
});

test("Git instructions in light and full briefs respect scoped approval and keep the lookup job read-only for Git", t => {
  const { lines, orchestrator, project } = setup();
  t.after(() => lines.close());
  const front = { orchestrator:"yes" };
  for (const askText of ["hello", "Implement a multi-module refactor across backend and UI"]) {
    const brief = orchestrator.brief(project, "job", { front }, { askText });
    assert.doesNotMatch(brief, /Never merge, push/);
    assert.match(brief, /Merge or push only .*explicitly authorizes that action, repository and changes for this task/);
    assert.match(brief, /Never delete\. Archive only if asked/);
    const withProjectRule = orchestrator.brief(project, "job", { front }, { askText, hasGitRule:true });
    assert.doesNotMatch(withProjectRule, /merge|push/i, "the project already supplies the Git rule");
    assert.match(withProjectRule, /Never delete\. Archive only if asked/);
  }
  assert.match(orchestrator.brief(project, "job", { front:{ ...front, job:"model-prices" } }), /Never merge, push or delete/);
});

test("a task added with parallel runs beside the Work already running on the Line, and the Line finishes after both", async () => {
  const { lines, service, orchestrator, project, fast, other } = setup();
  const made = await orchestrator.call(project, { do:"create-line", task:"slow: build the page", agent:fast.id, kind:"code" });
  await until(() => service.runs.size === 1, "the first Work running");
  const added = await orchestrator.call(project, { do:"add-task", line:made.line, task:"slow: write its tests", agent:other.id, kind:"code", parallel:true });
  assert.equal(added.parallel, true);
  assert.equal(service.lanes.get(`${project.id}/${made.line}`)?.size, 1, "the second Work runs alongside");
  const state = service.stateOf(project).lines.find(l => l.id === made.line) || service.stateOf(project).backlog.find(l => l.id === made.line);
  assert.deepEqual(state.stations.filter(s => s.kind === "work").map(s => s.state), ["active", "active"]);
  await until(() => !service.runs.size && !service.lanes.size && lineDoc(service, project, made.line).status === "done", "both Works finished");
  const doc = lineDoc(service, project, made.line), works = doc.steps.filter(s => s.kind === "work");
  assert.deepEqual(works.map(s => [s.who, s.done, Boolean(s.off)]), [["fake", true, false], ["other", true, false]]);
  // The two child processes can write their fixture logs in either order.
  const started = runs().filter(r => r.line === made.line);
  assert.equal(started.length, 2);
  const [first, second] = works.map(w => started.find(r => r.prompt.includes(`Current PenEcho Run: ${w.label.replace(/^Work(?=$|\s+\d+$)/, "Run")}.`)));
  assert.ok(first && second && Math.abs(second.at - first.at) < 600, "both assigned Works started together");
  assert.match(first.prompt, /<request>\nslow: build the page\n<\/request>/);
  assert.match(second.prompt, /<request>\nslow: write its tests\n<\/request>/);
  const stats = orchestrator.stats(project);
  assert.deepEqual(stats.rows.map(r => [r.agent, r.kind, r.works]).sort(), [["Fake fast", "build", 1], ["Other careful", "build", 1]]);
  lines.close();
});

test("stopping a Line stops the Works running alongside it too", async () => {
  const { lines, service, orchestrator, project, fast, other } = setup();
  const made = await orchestrator.call(project, { do:"create-line", task:"slow: one", agent:fast.id, kind:"code" });
  await until(() => service.runs.size === 1, "running");
  await orchestrator.call(project, { do:"add-task", line:made.line, task:"slow: two", agent:other.id, kind:"code", parallel:true });
  await orchestrator.call(project, { do:"stop", line:made.line });
  assert.equal(service.runs.size + service.lanes.size, 0);
  const works = lineDoc(service, project, made.line).steps.filter(s => s.kind === "work");
  assert.deepEqual(works.map(s => s.off), ["stopped", "stopped"]);
  lines.close();
});

test("work returns the complete saved answer, including links and text beyond a summary", async t => {
  const { lines, service, orchestrator, project, fast } = setup();
  t.after(() => lines.close());
  const made = await orchestrator.call(project, { do:"create-line", task:"answer the question", agent:fast.id, kind:"research" });
  await until(() => lineDoc(service, project, made.line).status === "done", "answer saved");
  const rel = F.detailPath(made.line, made.work);
  const answer = `The complete answer.\n\n${"Supporting evidence. ".repeat(1200)}\n\n[Evidence](../../files/evidence.md)\n\nFinal recommendation.`;
  service.store.writeText(project, rel, F.setSection(service.store.readText(project, rel).text, "Result", answer));
  const result = await orchestrator.call(project, { do:"work", line:made.line, work:made.work });
  assert.equal(result.result, answer);
});

test("a queued agent task gets its own Work and waits for all parallel participants", async t => {
  const { lines, service, orchestrator, project, fast, other } = setup();
  t.after(() => lines.close());
  const made = await orchestrator.call(project, { do:"create-line", task:"fixture-answer first delay=80", agent:fast.id, kind:"research" });
  const second = await orchestrator.call(project, { do:"add-task", line:made.line, task:"fixture-answer second delay=260", agent:other.id, parallel:true, kind:"research" });
  let steered = false;
  service.runs.get(service.key(project, made.line)).steer = async () => { steered = true; };
  const synthesis = await orchestrator.call(project, { do:"add-task", line:made.line, task:"compare the answers", agent:fast.id, kind:"chat" });
  assert.equal(steered, false, "an assigned task must not steer the current participant");
  assert.ok(synthesis.work && synthesis.work !== made.work && synthesis.work !== second.work);
  await until(() => lineDoc(service, project, made.line).status === "done", "participants and synthesis finished");
  const doc = lineDoc(service, project, made.line);
  assert.equal(doc.steps.filter(s => s.kind === "work").length, 3);
  const started = runs().filter(r => r.line === made.line).slice(-3);
  // The two participants start together; which one's agent is up first is not fixed.
  assert.deepEqual(started.slice(0, 2).map(r => r.request).sort(), ["fixture-answer first delay=80", "fixture-answer second delay=260"]);
  assert.equal(started[2].request, "compare the answers");
  const second260 = started.find(r => r.request.includes("delay=260"));
  assert.ok(started[2].at - second260.at >= 200, "synthesis starts after the last participant");
  assert.ok(doc.steps.filter(s => s.kind === "work").every(s => s.done && !s.off));
});

test("wait sees a surviving participant after the first participant fails", async t => {
  const { lines, service, orchestrator, project, fast, other } = setup();
  t.after(() => lines.close());
  const made = await orchestrator.call(project, { do:"create-line", task:"fixture-fail delay=60", agent:fast.id, kind:"code" });
  const second = await orchestrator.call(project, { do:"add-task", line:made.line, task:"fixture-answer survivor delay=250", agent:other.id, kind:"code", parallel:true });
  await until(() => !service.runs.size && service.lanes.size && !service.finishing.size, "first participant failed");
  const controller = new AbortController(); controller.abort();
  const waited = await orchestrator.call(project, { do:"wait", lines:[made.line] }, { signal:controller.signal });
  assert.equal(waited.done, false, "the remaining Work must still be counted");
  assert.equal(waited.lines[0].running, true);
  await until(() => !service.runs.size && !service.lanes.size && !service.finishing.size, "survivor finished");
  const doc = lineDoc(service, project, made.line);
  assert.equal(doc.status, "stopped");
  assert.equal(doc.steps.find(s => s.id === made.work).done, false, "the failed primary remains open for ordinary Retry");
  assert.equal((await orchestrator.call(project, { do:"work", line:made.line, work:made.work })).state, "error");
  assert.match(F.sectionText(service.store.readText(project, F.detailPath(made.line, made.work)).text, "Stopped"), /Fixture participant failed/);
  assert.equal(doc.steps.find(s => s.id === second.work).done, true);
  const result = (await orchestrator.call(project, { do:"work", line:made.line, work:second.work })).result;
  assert.equal(result, F.sectionText(service.store.readText(project, F.detailPath(made.line, second.work)).text, "Result"));
  assert.equal(F.resultOf(result).text, "Answer: fixture-answer survivor delay=250");
});

test("scores, prices and cost per Work feed the statistics; review waits for the person unless they asked", async () => {
  const { lines, service, orchestrator, project, fast } = setup();
  orchestrator.setPrice({ model:"fake-model", input:2, output:10, cached:0.2 });
  assert.deepEqual(orchestrator.prices().map(m => [m.model, m.input, m.output, m.cached]), [["fake-model", 2, 10, 0.2]]);
  assert.throws(() => orchestrator.setPrice({ model:"x", input:-1, output:1 }), /0 or more/);
  const made = await orchestrator.call(project, { do:"create-line", task:"do it", agent:fast.id, kind:"docs" });
  await until(() => lineDoc(service, project, made.line).status === "done", "finished");
  const view = await orchestrator.call(project, { do:"line", line:made.line });
  const work = view.steps.find(s => s.work);
  await orchestrator.call(project, { do:"rate", line:made.line, work:work.work, score:4, note:"clear" });
  await assert.rejects(orchestrator.call(project, { do:"rate", line:made.line, work:work.work, score:9 }), /1 \(unusable\) to 5/);
  for (const bad of [0.9, 5.1, "", null, "four"]) await assert.rejects(orchestrator.call(project, { do:"rate", line:made.line, work:work.work, score:bad }), /to one decimal/);
  // Between two steps: kept to one decimal, on the Line, in the record and in what goes to the Agent index and penecho.ai.
  assert.equal((await orchestrator.call(project, { do:"rate", line:made.line, work:work.work, score:4.26, note:"clear, one link unchecked" })).score, 4.3);
  assert.equal((await orchestrator.call(project, { do:"line", line:made.line })).steps.find(s => s.work).score, 4.3);
  assert.equal(orchestrator.scoresForLine(project, made.line)[0].score, 4.3);
  const row = orchestrator.stats(project).rows.find(r => r.kind === "write");
  assert.equal(row.score, 4.3); assert.equal(row.scored, 1);
  const sentDay = new Date().toISOString().slice(0, 10), sentRow = orchestrator.agentDays(project, { from:"2020-01-01", to:"2099-12-31" }).find(r => r.scoreCount);
  assert.deepEqual([sentRow.scoreSum, sentRow.scoreCount], [4.3, 1], `the day's sum keeps the decimal (${sentDay})`);
  // The orchestrator Line's own rule: the person reviews.
  const session = await orchestrator.start(project, { goal:"Get the docs done", preset:fast.id });
  await until(() => lineDoc(service, project, session.line).status === "done", "orchestrator finished");
  await assert.rejects(orchestrator.call(project, { do:"review", line:made.line }, { session:session.line }), /reviews these Runs themselves/);
  await orchestrator.call(project, { do:"review", line:made.line });
  assert.equal((await orchestrator.call(project, { do:"line", line:made.line })).steps.find(s => s.work).reviewed, true);
  // The Line it made shows under the orchestrator once it names it.
  service.writeDoc(project, made.line, F.setFront(service.readDoc(project, made.line), { "orchestrated by":lineDoc(service, project, session.line).front.id }));
  assert.deepEqual(orchestrator.sessions(project).map(x => [x.line, x.lines.map(l => l.line)]), [[session.line, [made.line]]]);
  // Its last finished Work is its report.
  assert.equal(orchestrator.sessions(project)[0].report, "Finished the work.");
  lines.close();
});

test("an orchestrator's run gets the brief and a pass that opens only its project's functions", async t => {
  const { lines, service, orchestrator, project, fast } = setup();
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  t.after(() => { server.close(); lines.close(); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  orchestrator.setBase(`http://127.0.0.1:${server.address().port}/api/lines/orchestrate`);
  const before = runs().length;
  const session = await orchestrator.start(project, { goal:"Plan the release", preset:fast.id, reviewForYou:true });
  await until(() => runs().length > before, "the orchestrator ran");
  const run = runs().at(-1);
  assert.match(run.prompt, /You are this project's orchestrator/);
  assert.match(run.prompt, /review for them/);
  assert.doesNotMatch(run.prompt, /roundtable/i);
  // PE-1097, PE-1190: short work stays with it, the solo brief stays compact, PenEcho picks who does a part, and wait/rate rules arrive lazily.
  assert.match(run.prompt, /In PenEcho, "sub-agents" means PenEcho Subtasks via `\$PENECHO_ORCH_HELPER` \(agents \/ decide \/ create-line\): use them for any user-requested sub-agent\/multi-agent task, and prefer them over a built-in general worker Agent\/subagent whenever running or delegating work in a child process \(even short asks\)\. For your own capability sub-tasks \(such as image generation like image-generator, web search, or private read-only search\), prefer your own built-in tools and capability subagents\./);
  assert.doesNotMatch(run.prompt, /private read-only search only/);
  assert.match(run.prompt, /The person asked for sub-agents, named agents\/models, or several\/all agents \(views, comparison, round table, side by side\): run PenEcho Subtasks, naming each part's agent/);
  assert.match(run.prompt, /simple fix done in about 5 minutes: do it yourself, with no decide call/);
  assert.match(run.prompt, /Longer or multi-part work.*first decide, then do\..*role:"decision".*advice without file changes/);
  assert.match(run.prompt, /Keep each change and its tests with one owner/);
  assert.match(run.prompt, /How to do it and how much to test is theirs/);
  // There are no proven workers yet. The brief still notes the presets the user can name.
  assert.match(run.prompt, /Decision: nobody free is rated above you\. Execution: nobody free fits auto-pick, so it stays with you\. 2 delegated presets are available in agents when the person asks for specific, multiple, or all agents\./);
  assert.doesNotMatch(run.prompt, /Wait for Runs to settle/, "wait/rating rules stay out of the solo brief");
  assert.match(run.prompt, /Report the job as one result and link what its parts made for the person/);
  assert.doesNotMatch(run.prompt, /your scores, and what is left/);
  assert.match(run.prompt, /Plan the release/);
  assert.ok(run.pass.length >= 32 && run.url.endsWith("/api/lines/orchestrate"));
  // Its functions are calls to this computer: a Codex sandbox with the network shut sent each one to an auto-reviewer, which refused a handoff (PE-658).
  assert.equal(run.network, true, "the orchestrator's run may reach PenEcho's functions");
  assert.ok(runs().slice(0, before).every(r => !r.network), "an ordinary Work keeps its sandbox's network shut");
  assert.equal(lineDoc(service, project, session.line).front.orchestrator, "yes");
  const post = (pass, body) => fetch(run.url, { method:"POST", headers:{ "content-type":"application/json", ...(pass ? { "x-penecho-pass":pass } : {}) }, body:JSON.stringify(body) });
  const help = await (await post(run.pass, { do:"help" })).json();
  const createLineHelp = help.functions.find(f => f.do === "create-line");
  const addTaskHelp = help.functions.find(f => f.do === "add-task");
  assert.ok(createLineHelp && addTaskHelp && help.functions.some(f => f.do === "wait"));
  assert.match(createLineHelp.does, /plan, research, design, build, check, or write/);
  assert.match(addTaskHelp.does, /plan, research, design, build, check, or write/);
  assert.doesNotMatch(createLineHelp.does, /code, chat, design, research/);
  assert.doesNotMatch(addTaskHelp.does, /code, chat, design, research/);
  assert.ok(!help.kinds.includes("roundtable"));
  const agents = await (await post(run.pass, { do:"agents" })).json();
  assert.ok(agents.agents.some(a => a.id === fast.id && a.canRun));
  assert.equal((await post("nope", { do:"help" })).status, 403);
  assert.equal((await post("", { do:"overview" })).status, 403);
  // A Line it makes says who made it; its own Line is not one to put tasks on.
  const made = await (await post(run.pass, { do:"create-line", task:"write the notes", agent:fast.id, kind:"docs", run:false })).json();
  const child = lineDoc(service, project, made.line);
  assert.equal(child.front["orchestrated by"], lineDoc(service, project, session.line).front.id);
  const home = service.stateFor(project, "home");
  const parent = home.lines.find(l => l.id === session.line), sub = home.lines.find(l => l.id === made.line);
  assert.equal(parent.orchestratorRef, child.front["orchestrated by"]);
  assert.equal(sub.orchestratedBy, parent.orchestratorRef);
  assert.equal(made.started, false);
  assert.equal(made.work, "");
  assert.equal(child.steps.length, 1);
  assert.ok(F.isUnsent(child.steps[0]));
  assert.equal(made.ask, child.steps[0].id);
  const view = await (await post(run.pass, { do:"line", line:made.line })).json();
  assert.deepEqual(view.steps, [{ ask:"write the notes", step:made.ask, unsent:true, savedAgentId:fast.id, kind:"write" }]);
  const own = await post(run.pass, { do:"add-task", line:session.line, task:"x" });
  assert.equal(own.status, 400);
  assert.deepEqual(await own.json(), { error:"Your own Task holds only your work. Start the first related part on a new Subtask with create-line, then add the others to that Subtask with add-task.", code:"OWN_LINE" });
  // The route it chose is kept on its Line and shown with its session.
  assert.equal((await post(run.pass, { do:"decide", route:"split", why:"" })).status, 400);
  assert.equal((await post(run.pass, { do:"decide", route:"split", why:"Notes are separate", parts:[{ task:"notes", agent:"nobody" }] })).status, 400);
  const decided = await (await post(run.pass, { do:"decide", route:"split", why:"The notes are\nseparate: a cheaper agent writes them.", parts:[{ task:"notes", kind:"docs", agent:fast.id }, { task:"plan", kind:"design", agent:"self" }] })).json();
  assert.deepEqual(decided, { route:"split", why:"The notes are separate: a cheaper agent writes them.", parts:2, delegated:1 });
  assert.equal(lineDoc(service, project, session.line).front["route why"], "The notes are separate: a cheaper agent writes them.");
  const planned = await (await post(run.pass, { do:"plan", kind:"docs" })).json();
  assert.equal(planned.kind, "write");
  assert.deepEqual(planned.agents.filter(a => a.you).map(a => a.agent), [fast.id]);
  const waited = await (await post(run.pass, { do:"wait", lines:[session.line], seconds:5 })).json();
  assert.equal(waited.done, true);
  // The tab's own routes: its orchestrators, the record and prices.
  const tab = (rest, body) => fetch(`http://127.0.0.1:${server.address().port}/api/lines/projects/${project.id}/orchestrator${rest}`, body ? { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify(body) } : {});
  const listed = (await (await tab("")).json()).sessions;
  assert.deepEqual(listed.map(x => [x.line, x.route, x.routeWhy]), [[session.line, "split", "The notes are separate: a cheaper agent writes them."]]);
  assert.deepEqual((await (await tab("/prices", { model:"fake-model", input:1, output:4 })).json()).models.map(m => m.model), ["fake-model"]);
  const record = await (await tab("/stats")).json();
  assert.deepEqual(record.models.map(m => [m.model, m.output]), [["fake-model", 4]]);
  assert.ok(Array.isArray(record.rows));
  assert.deepEqual((await (await tab("/prices", { model:"fake-model", remove:true })).json()).models, []);
  server.close(); lines.close();
});

test("a saved orchestrator drives an ordinary roundtable through HTTP and returns both opinions for human review", async t => {
  const { lines, service, project, fast, orchestrator } = setup();
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  t.after(() => { server.close(); lines.close(); });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  orchestrator.setBase(base + "/orchestrate");
  const tab = base + `/projects/${project.id}/orchestrator`;
  const response = await fetch(tab, { method:"POST", body:JSON.stringify({ goal:"fixture-roundtable", preset:fast.id }) });
  assert.equal(response.status, 200);
  const { line } = await response.json();
  await until(() => ["done", "stopped"].includes(lineDoc(service, project, line).status), "orchestrator report", 30000);
  const { sessions } = await (await fetch(tab)).json();
  assert.equal(sessions[0].status, "done", sessions[0].why);
  assert.equal(sessions[0].lines.length, 1);
  const child = sessions[0].lines[0];
  assert.equal(lineDoc(service, project, child.line).front["orchestrator work"], sessions[0].reportWork);
  assert.deepEqual(child.works.map(w => [w.agent, w.state, w.score, w.reviewed]), [
    ["fake", "done", 4, false], ["other", "done", 4, false], ["fake", "done", 5, false],
  ]);
  const full = await orchestrator.call(project, { do:"work", line, work:sessions[0].reportWork });
  assert.match(full.result, /Discussion complete/);
  assert.match(full.result, /choose A/);
  assert.match(full.result, /choose B/);
  const stats = await (await fetch(tab + "/stats?kind=research")).json();
  assert.deepEqual(stats.ratings.map(r => r.work).sort(), child.works.slice(0, 2).map(w => w.work).sort());
  assert.ok(stats.rows.every(r => r.works === 1 && r.preset));
  const ticket = { session:line }, target = { line:child.line, work:child.works[0].work };
  // PE-1779: a sub-Line it runs is the orchestrator's to accept, so its review mark goes on; the person's own Lines stay theirs.
  await orchestrator.call(project, { do:"review", ...target }, ticket);
  assert.equal((await orchestrator.call(project, { do:"line", line:child.line })).steps.find(s => s.work === target.work).reviewed, true);
  await assert.rejects(orchestrator.call(project, { do:"review", line }, ticket), { code:"PERSON_REVIEWS" });
  for (const view of ["home", "line"]) {
    const page = service.stateFor(project, view, { line:child.line });
    const subLine = page.lines.find(l => l.id === child.line);
    assert.equal(subLine.orchestratorWork, sessions[0].reportWork);
    assert.equal(subLine.stations.find(s => s.id === target.work).orchScore, 4);
  }
  const before = service.stateOf(project).rev;
  await orchestrator.call(project, { do:"rate", ...target, score:3, note:"Needs evidence" }, ticket);
  assert.notEqual(service.stateOf(project).rev, before);
  const [changed] = orchestrator.sessions(project)[0].lines[0].works;
  assert.equal(changed.score, 3); assert.equal(changed.note, "Needs evidence");
  const [latest] = orchestrator.stats(project).ratings;
  assert.equal(latest.work, target.work); assert.equal(latest.by, sessions[0].ref);
});

test("the agent receives the latest Ask with a readable copy of its Canvas drawing", async t => {
  const { lines, service, orchestrator, project, fast } = setup();
  t.after(() => lines.close());
  const sharp = require("sharp");
  const png = await sharp({ create:{ width:1, height:1, channels:4, background:"#142270" } }).png().toBuffer();
  const drawing = { path:"files/_incoming/sketch.png", name:"drawing.png", type:"image/png" };
  service.store.writeBytes(project, drawing.path, png);
  const goal = "Look at the circled row and explain the change.";
  const { line } = await orchestrator.start(project, { preset:fast.id, goal, attachments:[drawing] });
  await until(() => lineDoc(service, project, line).status === "done", "agent finishes reading the Ask");
  const request = runs().find(run => run.line === line)?.request;
  const imagePath = path.join(project.docsPath, "files", line, drawing.name);
  assert.ok(request?.includes(goal), "agent process received the typed words");
  assert.ok(request.includes(imagePath), "same request gives the agent the saved picture");
  assert.deepEqual(fs.readFileSync(imagePath), png);
  assert.deepEqual([...await sharp(imagePath).raw().toBuffer()], [20, 34, 112, 255]);
});

test("an orchestrator's Start moves an attached file into its Line's folder and links it in the Ask", async () => {
  const { lines, service, project, fast } = setup();
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/lines/projects/${project.id}`;
  const upload = await fetch(`${base}/upload?dir=files/_incoming&name=brief.txt`, { method:"POST", body:"Read this brief." });
  assert.equal(upload.status, 200);
  const file = await upload.json();
  assert.equal(file.path, "files/_incoming/brief.txt");
  const res = await fetch(`${base}/orchestrator`, { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify({ goal:"Use the brief", preset:fast.id, attachments:[file, { name:"no path" }, null, "brief.txt"] }) });
  assert.equal(res.status, 200);
  const { line } = await res.json();
  assert.equal(fs.existsSync(path.join(project.docsPath, "files", line, "brief.txt")), true, "the attachment is in the Line's folder");
  assert.equal(fs.existsSync(path.join(project.docsPath, "files/_incoming/brief.txt")), false, "it left the incoming folder");
  const escaped = line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(service.readDoc(project, line), new RegExp(`\\[brief\\.txt\\]\\(\\.\\./files/${escaped}/brief\\.txt\\)`), "the Ask links it");
  server.close(); lines.close();
});

test("a line's cost adds its Works at their own models' saved prices, counts unpriced ones apart and follows a price change", async () => {
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const directory = fs.mkdtempSync(path.join(temp, "line-cost-"));
  const orch = createOrchestrator({ service:{ stateOf:() => ({ lines:[] }) }, directory }), project = { id:"p" };
  const work = (id, model, tokens) => ({ id, kind:"work", state:"done", resolvedModel:model, tokens });
  // 600k fresh at 2, 300k read at 0.5, 100k written at 4, 50k out at 10: 1.2 + 0.15 + 0.4 + 0.5.
  const big = { inputTokens:1000000, outputTokens:50000, cacheReadInputTokens:300000, cacheWriteInputTokens:100000 };
  const stations = [{ id:"ask", kind:"ask", state:"done" }, work("w1", "model", big), work("w2", "other-model", { inputTokens:10, outputTokens:10 }), work("w3", "model", null)];
  assert.deepEqual(orch.lineCost(project, "line", stations), { usd:0, unpriced:2 }, "no price saved yet: both measured Works are unpriced");
  orch.setPrice({ model:"model", input:2, output:10, cached:0.5, cacheWrite:4 });
  assert.deepEqual(orch.lineCost(project, "line", stations), { usd:2.25, unpriced:1 });
  await new Promise(r => setTimeout(r, 10)); // Linux gives files written within 4 ms of each other the same time.
  orch.setPrice({ model:"model", input:4, output:10, cached:0.5, cacheWrite:4 });
  assert.equal(orch.lineCost(project, "line", stations).usd, 3.45, "a new price is read at once");
  assert.equal(orch.lineCost(project, "line", [{ id:"ask", kind:"ask" }, work("w3", "model", null)]), null, "nothing measured");
});

test("plan weighs each preset's quality and time against the coordinator's, and the brief carries it (PE-660)", () => {
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const directory = fs.mkdtempSync(path.join(temp, "route-")), project = { id:"p" }, now = Date.now();
  const tokens = { inputTokens:1000000, outputTokens:100000 };
  // Method 7.0 (M15): quality is the person's own Experience Rate, so each past Work carries the person's mark (good = y 1) and the
  // explicit effort it ran at; the reviewer scores in records.json below no longer move the rating.
  const station = (n, preset, model, state = "done", took = "6 min") => ({ id:`work-${n}`, label:`Work ${n}`, kind:"work", state, took, agent:"runner",
    savedAgentId:preset, picked:{ model, effort:preset === "big" ? "high" : "medium" }, rating:"good", startedAt:now, tokens });
  const past = [station(1, "big", "big-model"), station(2, "big", "big-model"), station(3, "big", "big-model"),
    station(4, "small", "acme-small-2"), station(5, "small", "acme-small-2"), station(6, "small", "acme-small-2"),
    // Another model under the same preset id is not its record, nor an older version its alias once ran.
    // Marked bad, they set the person's overall average P below 1 without being either preset's record.
    { ...station(7, "big", "big-model-2", "off"), rating:"bad" }, { ...station(8, "small", "acme-small-1", "off"), rating:"bad", startedAt:now - 10 * 86400000 }];
  const records = past.slice(0, 6).map((s, i) => ({ id:String(i), project:"p", line:"past", work:s.id, kind:"code", score:4, at:new Date(now).toISOString() }));
  fs.mkdirSync(path.join(directory, "orchestrator"));
  fs.writeFileSync(path.join(directory, "orchestrator", "records.json"), JSON.stringify({ records }));
  const presets = [{ id:"big", name:"Big", agent:"runner", model:"big-model", effort:"high", available:true },
    { id:"small", name:"Small", agent:"runner", model:"small", effort:"medium", available:true },
    { id:"new", name:"New", agent:"other", model:"new-model", available:true },
    { id:"off", name:"Off", agent:"runner", model:"small", available:true, allowDelegation:false }];
  let doc = "---\nid: PE-1\norchestrator: yes\n---\n\n# Job\n";
  const asked = past.flatMap(s => [{ id:`ask-${s.id}`, kind:"ask", state:"done", text:"Fix the failing login test on the settings page" }, s]);
  const service = { stateOf:() => ({ lines:[{ id:"past", stations:asked }, { id:"job", stations:[{ id:"work-1", kind:"work", state:"active", agent:"runner", savedAgentId:"big", picked:{ model:"big-model" } }] }] }),
    presets:{ list:() => ({ presets, default:"big" }), get:id => presets.find(p => p.id === id) },
    readDoc:() => doc, writeDoc:(_p, _s, md) => { doc = md; }, changed() {} };
  const orch = createOrchestrator({ service, directory });
  orch.setPrice({ model:"big-model", input:10, output:50 });
  orch.setPrice({ model:"acme-small-2", input:1, output:5 });
  orch.setPrice({ model:"new-model", input:2, output:10 });
  return orch.call(project, { do:"plan", kind:"code" }, { session:"job" }).then(async planned => {
    const by = Object.fromEntries(planned.agents.map(a => [a.agent, a]));
    assert.deepEqual(planned.agents.map(a => a.agent), ["big", "small", "new"]);
    assert.deepEqual([by.big.you, by.big.works, by.big.effectiveMinutes, by.big.qualityAdjustedMinutes], [true, 3, 6, 7.43]);
    // P = 6/8; three y = 1 pull 75 toward 100 with prior strength 10: (3 + 7.5) / 13 = 80.77 points, 6 min / 0.8077 = 7.43.
    assert.deepEqual([by.big.qualityPoints, by.new.qualityPoints], [80.77, 75], "an untried model starts at the person's average");
    assert.equal("finishRate" in by.big, false, "finish rate is neither counted nor shown");
    assert.deepEqual([by.small.model, by.small.fit, by.small.score, by.small.timingBasis, by.small.qualityAdjustedMinutes, by.small.kindBasis],
      ["acme-small-2", "parallel", 100, "exact", 9.43, "build"]);
    assert.deepEqual([by.new.works, by.new.timingBasis, by.new.qualityAdjustedMinutes, by.new.fit], [0, "project_kind_scope", 10, "trial"]);
    assert.equal(by.off, undefined, "a preset that does not allow assignments is not offered");
    // The brief says who could take a part, and leaves scores and prices to PenEcho's choice (PE-1190).
    const text = orch.brief(project, "job", { front:{ orchestrator:"yes" } }, { askText:"Fix the failing login test" });
    assert.match(text, /For build work now\. Decision: nobody free is rated above you\. Execution: Small may shorten an independent split\./);
    assert.doesNotMatch(text, /\$\d|\d\/5/);
    const lookup = orch.brief(project, "job", { front:{ orchestrator:"yes", job:"model-prices" } });
    assert.doesNotMatch(lookup, /role:"decision"|Execution:/);
    await assert.rejects(orch.call(project, { do:"decide", route:"delegate", why:"x" }), { code:"NOT_SESSION" });
    for (const [route, parts] of [["split", [{ task:"a", agent:"self" }]], ["delegate", []], ["split", [{ task:"a", agent:"small" }, { task:"b", agent:"small" }]],
      ["self", [{ task:"a", agent:"small" }]], ["delegate", [{ task:"a", agent:"small" }, { task:"b", agent:"self" }]]]) {
      await assert.rejects(orch.call(project, { do:"decide", route, why:"x", parts }, { session:"job" }), { code:"BAD_ROUTE" }, `${route} ${JSON.stringify(parts)}`);
    }
    await assert.rejects(orch.call(project, { do:"decide", route:"delegate", why:"x", parts:[{ task:"a", agent:"off" }] }, { session:"job" }), { code:"BAD_AGENT" });
    const kept = await orch.call(project, { do:"decide", route:"self", why:"A two-minute fix.", kind:"code" }, { session:"job" });
    assert.deepEqual(kept, { route:"self", why:"A two-minute fix.", parts:0, delegated:0 });
    assert.match(doc, /^route: self$/m);
    assert.match(doc, /^route why: A two-minute fix\.$/m);
    await orch.call(project, { do:"decide", route:"split", why:"Two parts.", parts:[{ task:"the fix", kind:"code", agent:"self" }, { task:"the\nnotes: all", kind:"docs", agent:"small" }] }, { session:"job" });
    assert.match(doc, /^route parts: "the fix → you; the notes: all → Small"$/m);
    assert.equal(F.splitFront(doc).front["route parts"], "the fix → you; the notes: all → Small");
    orch.setPrice({ model:"big-model", remove:true });
    const unpriced = await orch.call(project, { do:"plan", kind:"code" }, { session:"job" });
    assert.deepEqual(unpriced, planned);

  });
});

test("replaying a saved job reads Line records without walking its attachments", async t => {
  const { lines, service, project, fast, orchestrator } = setup();
  t.after(() => lines.close());
  const request = { goal:"Save this job once", preset:fast.id, requestId:require("node:crypto").randomUUID() };
  const saved = await orchestrator.start(project, request, { deferred:true });
  service.store.writeBytes(project, `files/${saved.line}/result.txt`, Buffer.from("result"));
  const scan = service.store.scan.bind(service.store);
  service.store.scan = (p, files, opts) => {
    assert.ok(Array.isArray(files), "replay must supply a fresh Line inventory");
    assert.ok(files.every(f => !f.path.startsWith("files/")), "attachments are irrelevant to request identity");
    return scan(p, files, opts);
  };
  assert.equal((await orchestrator.start(project, request, { deferred:true })).line, saved.line);
  service.writeDoc(project, saved.line, F.setFront(service.readDoc(project, saved.line), { status:"closed" }));
  assert.ok(fs.existsSync(path.join(project.docsPath, "archive", "lines", saved.line + ".md")));
  assert.deepEqual(await orchestrator.start(project, request, { deferred:true }), { line:saved.line, status:"closed" });
  await assert.rejects(orchestrator.start(project, { ...request, goal:"Something else" }, { deferred:true }), { code:"CONFLICT" });
});

test("jobs added for later are saved as unsent Asks, survive replay and reopening, and run with full Orchestrator logic when sent", async t => {
  const { lines, service, project, fast, other, orchestrator } = setup();
  t.after(() => lines.close());
  const usageKeys = [];
  const origUsage = service.onUsage;
  service.onUsage = key => { usageKeys.push(key); origUsage?.(key); };
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/api/lines/projects/${project.id}/orchestrator/save`;
  const attachment = { path:"files/_incoming/brief.txt", name:"brief.txt", type:"text/plain" };
  service.store.writeBytes(project, attachment.path, Buffer.from("Brief"));
  const request = { goal:"First saved job", preset:fast.id, attachments:[attachment], make:{ kind:"slides" }, requestId:require("node:crypto").randomUUID() };
  const save = async () => {
    const response = await fetch(url, { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify(request) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const later = { deferred:true };
  const [one, replay] = await Promise.all([save(), save()]);
  const two = await orchestrator.start(project, { ...request, goal:"Second saved job", attachments:[], requestId:require("node:crypto").randomUUID() }, later);
  const autoSaved = await orchestrator.start(project, { goal:"Fix the failing login test", preset:"auto", requestId:require("node:crypto").randomUUID() }, later);
  assert.equal(one.status, "waiting");
  assert.equal(two.status, "waiting");
  assert.equal(autoSaved.status, "waiting");
  assert.equal(replay.line, one.line);
  assert.notEqual(one.line, two.line);
  await assert.rejects(orchestrator.start(project, request), { code:"CONFLICT" });
  assert.equal(service.runs.size, 0);
  assert.ok(service.store.exists(project, `files/${one.line}/brief.txt`));
  // Saved like a normal Line "Not sent" Ask: no unstarted Work 1 placeholder, with savedAgentId kept on the Ask.
  const oneDoc = lineDoc(service, project, one.line);
  assert.equal(oneDoc.front.why, F.NOT_SENT);
  assert.equal(oneDoc.front.orchestrator, "yes");
  assert.equal(oneDoc.steps.length, 1);
  assert.equal(F.isUnsent(oneDoc.steps[0]), true);
  assert.equal(oneDoc.asks[0].make.kind, "slides");
  assert.equal(oneDoc.front["auto agent"], undefined);
  // PenEcho Auto defers selection until send time rather than stamping stale auto metadata at save time.
  const autoDoc = lineDoc(service, project, autoSaved.line);
  assert.equal(autoDoc.steps.length, 1);
  assert.equal(F.isUnsent(autoDoc.steps[0]), true);
  assert.equal(autoDoc.front["auto agent"], undefined);
  const sessions = orchestrator.sessions(project);
  const oneSession = sessions.find(s => s.line === one.line);
  const autoSession = sessions.find(s => s.line === autoSaved.line);
  assert.deepEqual([oneSession.unsent, oneSession.unsentStep, oneSession.unsentPreset, oneSession.agent], [true, "ask-1", fast.id, "fake"]);
  assert.deepEqual([autoSession.unsent, autoSession.unsentStep, autoSession.unsentPreset, autoSession.agent], [true, "ask-1", "auto", ""]);
  assert.equal(usageKeys.filter(k => k === "orchestrator-job").length, 0, "saving for later does not count as started yet");

  // Reopen PenEcho and verify saved unsent jobs survive intact, then send via run-unsent (same path as pic2 & Orchestrator Start).
  lines.close();
  const reopened = createProjectLines({ directory:service.directory, agents:fakeAgents(), serviceOptions:{ autoWatch:false } });
  t.after(() => reopened.close());
  const p = reopened.service.store.get(project.id);
  const reopenedUsage = [];
  const prevUsage = reopened.service.onUsage;
  reopened.service.onUsage = key => { reopenedUsage.push(key); prevUsage?.(key); };
  p.autoWake = false; reopened.service.store.save();
  assert.deepEqual(await reopened.orchestrator.start(p, request, later), { line:one.line, status:"waiting" });
  const beforeRuns = runs().length;
  // Sending from pic2 / Orchestrator card runs with full Orchestrator brief, env, network, make, attachments, and saved preset even with autoWake=false.
  const sentOne = await reopened.service.act(p, one.line, "run-unsent", { step:"ask-1" });
  assert.equal(sentOne.ok, true);
  assert.equal(sentOne.agent, "fake");
  await until(() => lineDoc(reopened.service, p, one.line).status === "done", "sending saved job finishes");
  const oneRun = runs().slice(beforeRuns).find(r => r.line === one.line);
  assert.ok(oneRun, "started agent run recorded");
  assert.match(oneRun.prompt, /You are this project's orchestrator|You are on an Orchestrator Line/);
  assert.match(oneRun.prompt, /They chose slides/);
  assert.equal(reopened.service.detailOf(p, F.detailPath(one.line, "work-1")).front["saved agent id"], fast.id);
  assert.equal(reopenedUsage.filter(k => k === "orchestrator-job").length, 1);
  assert.equal((await reopened.orchestrator.start(p, request, later)).status, "done");

  // Sending a PenEcho Auto saved job resolves autoPreset at send time, records auto frontmatter, and returns auto rationale.
  const sentAuto = await reopened.service.act(p, autoSaved.line, "run-unsent", { step:"ask-1", preset:"auto" });
  assert.equal(sentAuto.ok, true);
  assert.equal(sentAuto.auto?.agent, "", "its model is chosen as its Work starts, so none is named yet");
  await until(() => lineDoc(reopened.service, p, autoSaved.line).status === "done", "auto saved job finishes");
  const afterAuto = lineDoc(reopened.service, p, autoSaved.line);
  assert.ok(afterAuto.front["auto agent"], "records auto agent on send");
  assert.equal(afterAuto.front["auto kind"], "build");
  assert.equal(reopenedUsage.filter(k => k === "orchestrator-job").length, 2);

  // Starting the remaining saved job with a different preset picked from pic2 overrides the saved preset cleanly, while leaving others untouched before start.
  assert.equal(lineDoc(reopened.service, p, two.line).status, "waiting");
  await reopened.service.act(p, two.line, "run-unsent", { step:"ask-1", agent:other.agent, preset:other.id });
  await until(() => lineDoc(reopened.service, p, two.line).status === "done", "overridden saved job finishes");
  assert.equal(reopened.service.detailOf(p, F.detailPath(two.line, "work-1")).front["saved agent id"], other.id);
  assert.equal(lineDoc(reopened.service, p, two.line).front["auto agent"], undefined);

  // Direct service.begin() on a single-unsent-Ask Orchestrator Line also runs the same path.
  const three = await reopened.orchestrator.start(p, { goal:"Third saved job", preset:fast.id, requestId:require("node:crypto").randomUUID() }, later);
  await reopened.service.begin(p, three.line);
  await until(() => lineDoc(reopened.service, p, three.line).status === "done", "begin() starts saved Orchestrator job");
  assert.equal(reopened.service.detailOf(p, F.detailPath(three.line, "work-1")).front["saved agent id"], fast.id);

  // On a Git code project, sending a saved Orchestrator job sets area: Code and base just like starting from the Orchestrator inputbox.
  const { execFileSync } = require("node:child_process");
  const codeDir = path.join(temp, `orch-git-${Date.now()}`);
  fs.mkdirSync(codeDir, { recursive:true });
  execFileSync("git", ["init", "-b", "main"], { cwd:codeDir, stdio:"ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd:codeDir, stdio:"ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd:codeDir, stdio:"ignore" });
  fs.writeFileSync(path.join(codeDir, "README.md"), "hi\n");
  execFileSync("git", ["add", "README.md"], { cwd:codeDir, stdio:"ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd:codeDir, stdio:"ignore" });
  const gitProject = reopened.service.store.create({ name:"GitDemo", docsPath:path.join(temp, `git-docs-${Date.now()}`), codePath:codeDir });
  gitProject.defaultAgent = "fake";
  const gitSaved = await reopened.orchestrator.start(gitProject, { goal:"Refactor auth helper", preset:fast.id, requestId:require("node:crypto").randomUUID() }, later);
  assert.equal(lineDoc(reopened.service, gitProject, gitSaved.line).status, "waiting");
  await reopened.service.act(gitProject, gitSaved.line, "run-unsent", { step:"ask-1" });
  await until(() => lineDoc(reopened.service, gitProject, gitSaved.line).status === "done", "git saved orchestrator job finishes");
  const gitDoc = lineDoc(reopened.service, gitProject, gitSaved.line);
  assert.equal(gitDoc.front.area, "Code");
  assert.equal(gitDoc.front.base, "main");
});

// PE-927: one delegation took a coordinator about seven turns (decide, create-line, wait, work, rate, report). wait now gives the
// finished Work's result, create-line and add-task can wait in the same call, and why on create-line records the route.
test("wait gives a settled Line's newest Work with its result, cut when long, and says what a Line still going is doing", async t => {
  const { lines, service, orchestrator, project, fast } = setup();
  t.after(() => lines.close());
  const made = await orchestrator.call(project, { do:"create-line", task:"fixture-answer short", agent:fast.id, kind:"research" });
  const waited = await orchestrator.call(project, { do:"wait", lines:[made.line], seconds:10 });
  assert.equal(waited.done, true);
  const got = waited.lines[0], whole = await orchestrator.call(project, { do:"work", line:made.line, work:made.work });
  assert.deepEqual({ work:got.work, state:got.state, agent:got.agent, result:got.result }, { work:made.work, state:"done", agent:whole.agent, result:whole.result });
  assert.match(got.result, /Answer: fixture-answer short/);
  assert.equal(got.resultCut, undefined);
  assert.equal(got.works, undefined, "a Line with one Work names no others");

  // A long answer keeps its start and its end; work still has all of it.
  const rel = F.detailPath(made.line, made.work), long = `Start of the answer.\n\n${"Supporting evidence. ".repeat(1200)}\n\nFinal recommendation.`;
  service.store.writeText(project, rel, F.setSection(service.store.readText(project, rel).text, "Result", long));
  const cut = (await orchestrator.call(project, { do:"wait", lines:[made.line], seconds:1 })).lines[0];
  assert.equal(cut.resultCut, true);
  assert.ok(cut.result.length < 8200 && cut.result.length < long.length, `${cut.result.length} characters`);
  assert.ok(cut.result.startsWith("Start of the answer.") && cut.result.endsWith("Final recommendation."));
  assert.match(cut.result, /characters left out here: call work for all of it/);
  assert.equal((await orchestrator.call(project, { do:"work", line:made.line, work:made.work })).result, long);

  // A second Work on the Line: the newest one's result, and the Line's Works by id.
  const second = await orchestrator.call(project, { do:"add-task", line:made.line, task:"fixture-answer second", agent:fast.id, kind:"research" });
  const both = (await orchestrator.call(project, { do:"wait", lines:[made.line], seconds:10 })).lines[0];
  assert.equal(both.work, second.work);
  assert.deepEqual(both.works.map(w => w.work), [made.work, second.work]);

  // Still going: no result yet, and how long it has been quiet.
  const slow = await orchestrator.call(project, { do:"create-line", task:"fixture-answer delay=350", agent:fast.id, kind:"code" });
  const stop = new AbortController(); stop.abort();
  const going = await orchestrator.call(project, { do:"wait", lines:[slow.line] }, { signal:stop.signal });
  assert.equal(going.done, false);
  assert.ok(!("result" in going.lines[0]) && !("work" in going.lines[0]));
  assert.equal(typeof going.lines[0].quietSeconds, "number");
  await until(() => lineDoc(service, project, slow.line).status === "done", "the slow Work finished");
});

// PE-927, from 254 coordinator Works: parts handed off ran one after another (side by side for 6% of their time), half of them
// ran under five minutes, and each finished Work took a turn to rate. decide now starts every briefed part at once.
test("decide starts every briefed part side by side and waits for them in the same call; rate takes several at once", async t => {
  const { lines, service, orchestrator, project, fast, other } = setup();
  t.after(() => lines.close());
  const parent = await orchestrator.start(project, { goal:"fixture-answer coordinate delay=9000", preset:fast.id });
  orchestrator.setBase("http://127.0.0.1:3888/api/lines/orchestrate");
  const pass = orchestrator.env(project, parent.line, lineDoc(service, project, parent.line)).PENECHO_ORCH_PASS;
  await until(() => runs().some(r => r.line === parent.line), "the coordinator started");
  const told = runs().find(r => r.line === parent.line).prompt;
  // PE-1065, PE-1097 & PE-1190: the lean brief keeps the handoff bar and moves wait/check/rate rules onto the first delegation reply.
  assert.match(told, /Delegate independent parts to comparable or stronger agents.*Start independent parts together and run dependent parts in order/);
  assert.match(told, /Keep each change and its tests with one owner/);
  assert.doesNotMatch(told, /ten minutes|under ten|does not decide it|third to a half|Wait for Runs to settle/);
  const args = { do:"decide", route:"split", why:"Two independent checks run side by side while I write the summary.", wait:20, parts:[
    { task:"summary", kind:"docs", agent:"self" },
    { task:"check A", kind:"research", agent:other.id, brief:"fixture-answer part-A delay=500" },
    { task:"check B", kind:"research", agent:fast.id, brief:"fixture-answer part-B delay=500" }] };
  const decided = await orchestrator.agentCall(pass, args, null, { opId:"op-decide-start-1" });
  assert.equal(decided.route, "split");
  assert.match(decided.next, /Wait for Runs to settle in one wait call.*several at once with rates/, "lazy handoff guidance arrives on first delegation");
  assert.match(decided.next, /Your own Task holds only your work: assignments go on Subtasks/);
  assert.deepEqual(decided.started.map(part => part.task), ["check A", "check B"]);
  assert.ok(decided.started.every(part => part.line && part.work && !part.error));
  assert.equal(decided.waited.done, true, "the same call waited for both");
  assert.deepEqual(decided.waited.lines.map(l => /part-[AB]/.exec(l.result)?.[0]).sort(), ["part-A", "part-B"]);
  // Side by side: each took a second and a half, and the second began before the first ended.
  const began = ["part-A", "part-B"].map(name => runs().find(r => r.request.includes(name)).at);
  assert.ok(Math.abs(began[0] - began[1]) < 1200, `started ${Math.abs(began[0] - began[1])} ms apart`);
  const front = lineDoc(service, project, parent.line).front;
  assert.equal(front.route, "split");
  assert.match(front["route parts"], /summary → you; check A → Other careful; check B → Fake fast/);
  const children = () => service.store.scan(project).topics.filter(topic => topic.doc.front["orchestrated by slug"] === parent.line);
  assert.equal(children().length, 2);
  // Sent again, as the helper does after PenEcho restarted: the same two Lines, none made twice.
  const again = await orchestrator.agentCall(pass, args, null, { opId:"op-decide-start-1" });
  assert.deepEqual(again.started.map(part => part.line), decided.started.map(part => part.line));
  assert.equal(again.waited.done, true);
  assert.equal(children().length, 2);
  // Both rated in one call; one that cannot be rated says why and stops nothing.
  const [a, b] = decided.started;
  const rated = await orchestrator.agentCall(pass, { do:"rate", rates:[{ line:a.line, work:a.work, score:4, note:"Answered; one gap." }, { line:b.line, work:b.work, score:5, note:"Checked against the fixture." }, { line:a.line, work:"work-99", score:3 }] });
  assert.equal(rated.rated.length, 2);
  assert.equal(rated.errors.length, 1);
  assert.deepEqual(orchestrator.scoresForLine(project, a.line).map(score => score.score), [4]);
  assert.deepEqual(orchestrator.scoresForLine(project, b.line).map(score => score.score), [5]);
  // A part with no brief is only recorded, as before.
  const plain = await orchestrator.agentCall(pass, { do:"decide", route:"delegate", why:"The whole check goes to another agent.", parts:[{ task:"the check", kind:"research", agent:other.id }] });
  assert.equal(plain.started, undefined);
  assert.equal(children().length, 2);
  const alone = await orchestrator.agentCall(pass, { do:"decide", route:"self", why:"A small change I have the context for.", kind:"code" });
  assert.equal(alone.route, "self");
  await service.act(project, parent.line, "stop").catch(() => {});
});

test("silent route: self default records route and inferred kind, clears stale route on follow-ups, and keeps rate/stats working (PE-1097)", async t => {
  const { lines, service, orchestrator, project, fast, other } = setup();
  t.after(() => lines.close());
  // Work 1 finishes solo without ever calling decide -> PenEcho records route: self and infers kind ("code").
  const job = await orchestrator.start(project, { goal:"Fix the failing login test", preset:fast.id });
  await until(() => lineDoc(service, project, job.line).status === "done", "solo Work 1 finished");
  assert.equal(lineDoc(service, project, job.line).front.route, "self");
  assert.equal(lineDoc(service, project, job.line).front["route why"], undefined);
  const rec1 = orchestrator.records(project).find(r => r.line === job.line && r.work === "work-1");
  assert.equal(rec1?.kind, "build");
  assert.equal(rec1?.kindSource, "inferred");
  // Rating Work 1 without passing kind succeeds instead of failing with BAD_KIND, and stats include it under "build".
  const rated1 = await orchestrator.call(project, { do:"rate", line:job.line, work:"work-1", score:4.5, note:"Clean solo fix." });
  assert.equal(rated1.kind, "build");
  assert.ok(orchestrator.stats(project, { kind:"build" }).rows.some(r => r.works >= 1));

  // Simulate Work 1 having recorded route: split, then send a follow-up Ask (Work 2) that works solo without decide.
  service.writeDoc(project, job.line, F.setFront(service.readDoc(project, job.line), {
    route:"split", "route why":"Work 1 split across agents.", "route parts":"part A → you; part B → Other",
  }));
  await service.request(project, { topic:job.line, text:"Write a README for this feature", preset:fast.id });
  await until(() => lineDoc(service, project, job.line).status === "done" && lineDoc(service, project, job.line).steps.some(s => s.id === "work-2" && s.done), "follow-up Work 2 finished");
  const front2 = lineDoc(service, project, job.line).front;
  assert.equal(front2.route, "self", "stale split route from Work 1 was cleared and replaced by silent self default");
  assert.equal(front2["route why"], undefined);
  assert.equal(front2["route parts"], undefined);
  const rec2 = orchestrator.records(project).find(r => r.line === job.line && r.work === "work-2");
  assert.equal(rec2?.kind, "write");
  assert.equal(rec2?.kindSource, "inferred");

  // Follow-up Work 3 that delegates via create-line { why } without calling decide is not blocked by Work 2's route: self.
  await service.request(project, { topic:job.line, text:"fixture-answer coordinate delay=3000", preset:fast.id });
  await until(() => service.heldWorks(project, job.line).some(r => r.stepId === "work-3"), "Work 3 active");
  assert.equal(lineDoc(service, project, job.line).front.route, undefined, "stale route cleared when follow-up Work 3 launched");
  const delegated = await orchestrator.call(project, {
    do:"create-line", task:"fixture-answer delegated part", agent:other.id, kind:"research", why:"Cheaper agent handles the research.",
  }, { session:job.line });
  assert.match(delegated.next, /Delegation rules:.*Wait for Runs to settle/, "first delegation call delivers lazy handoff guidance");
  const secondDelegation = await orchestrator.call(project, {
    do:"add-task", line:delegated.line, task:"fixture-answer second part", agent:other.id, kind:"research",
  }, { session:job.line });
  assert.equal(secondDelegation.next, undefined, "handoff guidance is delivered only once per Work");
  assert.equal(lineDoc(service, project, job.line).front.route, "delegate");
  await service.act(project, job.line, "stop").catch(() => {});
});

// PE-1779: the orchestrator answers its sub-Lines' questions; one only the person answers needs their word first.
test("the orchestrator answers a sub-Line's routine question, and only passes on the person's own kind after they spoke", async () => {
  const { lines, service, orchestrator, project, fast } = setup();
  const session = await orchestrator.start(project, { goal:"Get the docs done", preset:fast.id });
  await until(() => lineDoc(service, project, session.line).status === "done", "orchestrator finished");
  // Its earlier Asks are from before the sub-Lines asked.
  service.writeDoc(project, session.line, service.readDoc(project, session.line).replace(/^## Ask · \d{4}-\d\d-\d\d \d\d:\d\d/gm, "## Ask · 2026-01-01 00:00"));
  const sub = (slug, text) => service.writeDoc(project, slug, F.setAbove([
    "---", `id: PE-${slug}`, "status: waiting", 'who: "@fake"', `orchestrated by slug: ${session.line}`, "created: 2026-12-08 05:00", "---", "", `# ${slug}`, "",
    "## Ask · 2026-12-08 05:48", "", "Design the flow", "", "## [x] Work 1 · @fake · 5 min", "", "Before or after?", "",
  ].join("\n"), F.QUESTIONS, F.renderQuestions([{ text, options:["Before", "After"], from:"fake" }])));
  sub("routine", "Check the UI before Build or together after Build?");
  sub("yours", "Push the branch to origin main now?");
  const state = slug => service.stateOf(project).lines.find(l => l.id === slug) || service.stateOf(project).landed.find(l => l.id === slug);
  assert.equal(state("routine").orchOwned, true);
  assert.equal(state("yours").orchOwned, true);
  assert.equal(state("yours").asksYou, undefined, "sub-Lines never ask the person directly");
  assert.equal(LINE_STATUS.lineNeedsYou(state("yours")), false);
  assert.equal(LINE_STATUS.orchAnswers(state("yours")), true);
  // Direct user answer / dismiss on an orchestrator-owned sub-Line is refused: parent handles it.
  await assert.rejects(service.answer(project, "routine", "Check the UI before Build or together after Build?", "After"), { code:"PARENT_HANDLES_QUESTIONS" });
  await assert.rejects(service.answer(project, "yours", "Push the branch to origin main now?", "Before"), { code:"PARENT_HANDLES_QUESTIONS" });
  await assert.rejects(service.act(project, "yours", "dismiss-questions", {}), { code:"PARENT_HANDLES_QUESTIONS" });

  const asked = await orchestrator.call(project, { do:"line", line:"routine" });
  assert.equal(asked.questions.length, 1);
  assert.deepEqual(asked.questions[0].options, ["Before", "After"]);
  assert.equal((await orchestrator.call(project, { do:"line", line:"yours" })).questions[0].yours, true);
  // Only the orchestrator that runs the sub-Line answers, and with one of its options.
  await assert.rejects(orchestrator.call(project, { do:"answer", line:"routine", answer:"After" }), { code:"NOT_ORCHESTRATOR" });
  await assert.rejects(orchestrator.call(project, { do:"answer", line:"routine", answer:"Later" }, { session:session.line }), { code:"NOT_AN_OPTION" });
  await orchestrator.call(project, { do:"answer", line:"routine", answers:{ [asked.questions[0].id]:"After" } }, { session:session.line });
  const answered = F.parseLine(service.readDoc(project, "routine"));
  assert.match(F.sectionText(service.readDoc(project, "routine"), F.ANSWERED) || "", /Check the UI before Build or together after Build\? \*\*After\*\*/);
  assert.equal(F.sectionText(service.readDoc(project, "routine"), F.DECIDED), null, "not Decided by you");
  const orchAsk = answered.steps.filter(s => s.kind === "ask").pop();
  if (orchAsk.text !== "Design the flow") assert.match(orchAsk.text, /^Answered by the Orchestrator: /);
  assert.equal(state("routine").orchOwned, true, "still the orchestrator's");
  // The person's own kind of question: refused until they said something on the orchestrator's Line.
  const yoursId = (await orchestrator.call(project, { do:"line", line:"yours" })).questions[0].id;
  await assert.rejects(orchestrator.call(project, { do:"answer", line:"yours", answers:{ [yoursId]:"Before" } }, { session:session.line }), { code:"PERSONS_QUESTION" });
  await assert.rejects(orchestrator.call(project, { do:"answer", line:"yours", answers:{ [yoursId]:"Before" }, personSaid:true }, { session:session.line }), { code:"PERSONS_QUESTION" });
  service.writeDoc(project, session.line, F.updateSteps(service.readDoc(project, session.line), steps => { steps.push(F.askStep({ words:"Yes, push it first" })); }));
  await orchestrator.call(project, { do:"answer", line:"yours", answers:{ [yoursId]:"Before" }, personSaid:true }, { session:session.line });
  assert.match(F.sectionText(service.readDoc(project, "yours"), F.DECIDED) || "", /\*\*Before\*\*/);
  await until(() => !service.runs.size && !service.lanes.size, "answers settled");
  lines.close();
});

test("a sub-Line asking while its orchestrator is idle wakes it once, with the question to answer", async () => {
  const { lines, service, orchestrator, project, fast } = setup();
  const session = await orchestrator.start(project, { goal:"Get the docs done", preset:fast.id });
  await until(() => lineDoc(service, project, session.line).status === "done" && !service.runs.size, "orchestrator finished");
  const now = F.nowLabel();
  service.writeDoc(project, "asks", F.setAbove([
    "---", "id: PE-ASKS", "status: waiting", 'who: "@fake"', `orchestrated by slug: ${session.line}`, `created: ${now}`, "---", "", "# asks", "",
    `## Ask · ${now}`, "", "Design the flow", "", "## [x] Work 1 · @fake · 1 min", "", "Before or after?", "",
  ].join("\n"), F.QUESTIONS, F.renderQuestions([{ text:"Check the UI before Build or together after Build?", options:["Before", "After"], from:"fake" }])));
  const woken = () => lineDoc(service, project, session.line).steps.filter(s => s.kind === "ask" && s.via === "Orchestrator");
  orchestrator.subLineAsked(project, "asks");
  await until(() => woken().length === 1, "woken with an Ask");
  assert.match(woken()[0].text, /PE-ASKS \(line "asks"\) asks: \[[^\]]+\] Check the UI before Build or together after Build\? \(Before \| After\)/);
  assert.match(woken()[0].text, /Answer each with answer/);
  // Not the person's own Ask: what finished before it still waits for them.
  assert.equal(LINE_STATUS.ownAsk({ kind:"ask", via:woken()[0].via, text:woken()[0].text }), false);
  await until(() => lineDoc(service, project, session.line).status === "done" && !service.runs.size, "woken run finished");
  orchestrator.subLineAsked(project, "asks");
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(woken().length, 1, "once for the same question");
  lines.close();
});

test("orchestrator.sessions groups children linearly and reuses cached state topics without redundant parsedDoc reads", async () => {
  const { lines, service, orchestrator, project } = setup();
  const now = F.nowLabel();
  const write = (slug, front, body = "") => service.writeDoc(project, slug, [
    "---", ...front, `created: ${now}`, "---", "", `# ${slug}`, "", `## Ask · ${now}`, "", "Do the work", "", body,
  ].join("\n"));
  write("orch-a", ["id: PE-100", "status: done", "orchestrator: yes"]);
  write("orch-b", ["id: PE-200", "status: done", "orchestrator: yes"]);
  write("child-a1", ["id: PE-101", "status: done", "orchestrated by: PE-100"]);
  write("child-a2", ["id: PE-102", "status: done", "orchestrated by slug: orch-a"]);
  write("child-b1", ["id: PE-201", "status: done", "orchestrated by: PE-200"]);

  // Warm cached state so service.states holds current state and topics.
  service.stateOf(project);
  let parsedDocCalls = 0;
  const origParsedDoc = service.parsedDoc.bind(service);
  service.parsedDoc = (...args) => { parsedDocCalls++; return origParsedDoc(...args); };

  const list = orchestrator.sessions(project);
  assert.equal(parsedDocCalls, 0, "sessions() reuses cached state topics instead of calling parsedDoc per line");
  const byId = new Map(list.map(s => [s.line, s]));
  assert.deepEqual(byId.get("orch-a").lines.map(c => c.line).sort(), ["child-a1", "child-a2"]);
  assert.deepEqual(byId.get("orch-b").lines.map(c => c.line), ["child-b1"]);
  lines.close();
});

test("sub-agent routing prefers PenEcho Subtasks for worker delegation while allowing built-in capability tools/subagents across light, full, resumed, and subtask runs (PE-2204)", async t => {
  const { lines, service, orchestrator, project, fast } = setup();
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  t.after(() => { server.close(); lines.close(); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  orchestrator.setBase(`http://127.0.0.1:${server.address().port}/api/lines/orchestrate`);

  const orchDoc = F.parseLine("---\norchestrator: yes\nstatus: working\nwho: @fake\n---\n\n# Orch\n\n## Ask · 2026-12-13 07:34\n\nHello\n");
  assert.equal(orchestrator.briefTag("light"), "light:v3");
  assert.equal(orchestrator.briefTag("full"), "full:v3");

  // Platform and runner helper references across light and full briefs.
  const unixLight = orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"hello", platform:"darwin" });
  const winLight = orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"hello", platform:"win32" });
  const builtInFull = orchestrator.brief(project, "orch", orchDoc, { agent:"penecho", askText:"Implement a multi-module refactor across backend and UI" });
  for (const [text, helper] of [[unixLight, "`$PENECHO_ORCH_HELPER`"], [winLight, "`$env:PENECHO_ORCH_HELPER`"], [builtInFull, "`orchestrate`"]]) {
    assert.ok(text.includes(`In PenEcho, "sub-agents" means PenEcho Subtasks via ${helper} (agents / decide / create-line):`));
    assert.match(text, /prefer them over a built-in general worker Agent\/subagent whenever running or delegating work in a child process/);
    assert.match(text, /image generation like image-generator, web search, or private read-only search/);
    assert.doesNotMatch(text, /private read-only search only/);
  }

  // Legacy v1/v2 resumed sessions receive the updated v3 rule once, then deduplicate on subsequent turns.
  for (const legacyTag of ["light", "light:v2", "full", "full:v2"]) {
    assert.match(orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"hello", resumedBrief:legacyTag }), /image-generator/);
    assert.match(orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"Implement a multi-module refactor", resumedBrief:legacyTag }), /image-generator/);
  }
  assert.equal(orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"hello", resumedBrief:"light:v3" }), "");
  assert.match(orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"Implement a multi-module refactor", resumedBrief:"light:v3" }), /You are this project's orchestrator/);
  assert.equal(orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"hello", resumedBrief:"full:v3" }), "");
  assert.equal(orchestrator.brief(project, "orch", orchDoc, { agent:"fake", askText:"Implement a multi-module refactor", resumedBrief:"full:v3" }), "");

  // End-to-end delegated PenEcho Subtask prompt allows built-in capability tools/subagents while still blocking recursive worker delegation.
  const parent = await orchestrator.start(project, { goal:"Coordinate design", preset:fast.id });
  await until(() => lineDoc(service, project, parent.line).status === "done", "parent settled");
  const beforeSub = runs().length;
  const sub = await orchestrator.call(project, {
    do:"create-line", task:"Generate a cat illustration", agent:fast.id, kind:"design", why:"Delegate illustration part.",
  }, { session:parent.line });
  await until(() => runs().length > beforeSub && lineDoc(service, project, sub.line).status === "done", "subtask ran");
  const subRun = runs().find(r => r.line === sub.line);
  assert.ok(subRun, "captured delegated subtask prompt");
  assert.match(subRun.prompt, /You do one part of a larger job\./);
  assert.match(subRun.prompt, /start no other worker agents or sub-agents, though your own built-in capability tools and capability subagents \(such as image generation, web search, or private read-only search\) are fine\./);
  assert.doesNotMatch(subRun.prompt, /start no other agents or sub-agents\./);
  assert.match(subRun.prompt, /for standalone UI designs or prototypes \(not standalone images or illustrations\), save self-contained \.html pages marked with <html data-penecho-prototype>/);
  const helpText = fs.readFileSync(path.join(project.docsPath, ".penecho", "agent-help-cli.md"), "utf8");
  assert.match(helpText, /For standalone raster artwork, photos, or illustrations when Canvas was not asked for, use your own image generator or tools/);

  // End-to-end resumed session through Service keeps full:v3 across a light follow-up and subsequent full follow-up without re-sending the brief.
  const sessKey = service.key(project, parent.line);
  assert.equal(service.sessions[sessKey]?.[":work:work-1"]?.orchBrief, "full:v3");
  const beforeFollowUp = runs().length;
  await service.request(project, { topic:parent.line, text:"hello", preset:fast.id });
  await until(() => runs().length > beforeFollowUp && lineDoc(service, project, parent.line).steps.some(s => s.id === "work-2" && s.done), "light follow-up settled");
  const lightFollowRun = runs().slice(beforeFollowUp).find(r => r.line === parent.line);
  assert.ok(lightFollowRun, "captured light follow-up prompt");
  assert.equal(service.sessions[sessKey]?.[":work:work-2"]?.orchBrief, "full:v3", "light follow-up preserves full:v3");
  assert.doesNotMatch(lightFollowRun.prompt, /You are this project's orchestrator|You are on an Orchestrator Task/);
  const beforeFullFollowUp = runs().length;
  await service.request(project, { topic:parent.line, text:"Plan the next multi-module architecture phase", preset:fast.id });
  await until(() => runs().length > beforeFullFollowUp && lineDoc(service, project, parent.line).steps.some(s => s.id === "work-3" && s.done), "full follow-up settled");
  const fullFollowRun = runs().slice(beforeFullFollowUp).find(r => r.line === parent.line);
  assert.ok(fullFollowRun, "captured full follow-up prompt");
  assert.equal(service.sessions[sessKey]?.[":work:work-3"]?.orchBrief, "full:v3");
  assert.doesNotMatch(fullFollowRun.prompt, /You are this project's orchestrator|You are on an Orchestrator Task/);
});
