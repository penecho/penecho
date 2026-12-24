require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const tools = () => require("../../modules/bots/tools.js");
test("English and Chinese risks, archive and interval boundary", () => {
  const { riskOf } = tools();
  for(const [risk,words] of Object.entries({ merge:["merge it","合并"],push:["push","推送"],delete:["delete it","删除"],publish:["publish","发布"],spend:["pay","付款"] })) {
    for(const task of words) assert.equal(riskOf("task",{ task }),risk);
  }
  assert.equal(riskOf("task",{ do:"status",to:"archive" }),"delete");
  assert.equal(riskOf("routine",{ do:"create",when:{ every:"minutes",minutes:30 } }),"spend");
  assert.ok(!riskOf("routine",{ do:"create",when:{ every:"hour",minute:5 } }));
  assert.ok(!riskOf("task",{ task:"emergency payload" }));
});
test("only new and appended briefs bypass confirmation for risk words", () => {
  const { riskOf } = tools();
  for (const action of ["create-line","add-task"]) {
    assert.equal(riskOf("task",{ do:action,title:"Reset button",task:"Ensure no dropped messages." },["移除发布按钮"]),"");
  }
  for (const action of ["start-line","retry","answer"]) {
    assert.equal(riskOf("task",{ do:action,line:"saved" },["删除"]),"delete");
  }
  assert.equal(riskOf("routine",{ do:"remove" }),"delete");
});
test("scoped tools reject foreign targets including schedule ids",async () => {
  const projects = [{ id:"a" },{ id:"b" }];
  const bot = { id:"p-a",scope:{ kind:"project",projectId:"a" } };
  const list = tools().botTools({ bot,projects,schedules:{ views:() => [{ id:"s",project:"b" }] } });
  assert.deepEqual(list.map(t => t.name).sort(),["canvas","find","note","routine","status","task"]);
  for(const item of list) await assert.rejects(item.run({ project:"b" }),{ code:"BOT_SCOPE" });
  await assert.rejects(list.find(t => t.name==="routine").run({ do:"run",id:"s" }),{ code:"BOT_SCOPE" });
});
test("real orchestrator without session distinguishes bots from anonymous callers",async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-orch-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const project = { id:"a" }, line = { id:"x",stations:[],questions:[{ text:"Which colour?",options:["red","blue"] }] };
  const F = require("../../modules/projects/format.js");
  const preset = { id:"fake",agent:"fake",available:true };
  const doc = F.initialLine({ title:"Test",id:"x",steps:[F.askStep({ words:"hello" })] });
  line.stations.push({ id:"ask",kind:"ask",unsent:true,savedAgentId:"fake" },{ id:"w",kind:"work",state:"done",out:"result" });
  line.status = "stopped";
  const service = { presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    createTopic:async () => ({ slug:"x" }),readDoc:() => doc,parsedDoc:() => F.parseLine(doc),
    begin:async () => {},startsNow:new Set(),key:() => "x",runUnsent:async () => ({ step:"w" }),
    addAgentTask:async () => ({ step:"w",parallel:false }),
    stateOf:() => ({ lines:[line] }),answer:async () => {},act:async () => {},store:{ readText:() => ({ hash:"h" }) } };
  const orch = createOrchestrator({ service,directory });
  t.after(() => orch.close());
  const args = { do:"answer",line:"x",answer:"red" };
  await assert.rejects(orch.call(project,args,{ session:"" }),{ code:"NOT_ORCHESTRATOR" });
  for(const action of ["overview","stop","review","todo","status","rename"]) await orch.call(project,{ do:action,line:"x",to:"pin",title:"new" },{ session:"" });
  for(const action of ["line","work","start-line","add-task","retry","create-line"]) {
    const result = await orch.call(project,{ do:action,line:"x",work:"w",kind:"build",agent:"fake",task:"test" },{ session:"" });
    assert.equal(result.line,"x",action);
  }
  assert.equal((await orch.call(project,args,{ session:"",bot:"p-a" })).answered,1);
});
test("Auto and explicit saved models expose the same route the engine uses", () => {
  const { pickModel } = require("../../modules/bots/model.js");
  const available = [{ id:"c",agent:"codex",name:"CLI",available:true,answers:true },{ id:"p",agent:"penecho",name:"Hosted",available:true,answers:true }];
  const deps = { presets:{ list:() => ({ presets:available,default:"c" }),get:id => available.find(p => p.id===id) },penechoSource:{ signedIn:() => true } };
  assert.equal(pickModel({},deps).backend,"direct");
  assert.deepEqual(pickModel({ agent:"c" },deps),{ backend:"cli",label:"CLI",slow:true });
  deps.penechoSource = null;
  assert.equal(pickModel({},deps).backend,"cli");
  assert.equal(pickModel({ agent:"p" },deps).backend,"direct");
  assert.throws(() => pickModel({ agent:"missing" },deps),{ code:"BOT_NO_AGENT" });
});
test("Auto on the hosted model answers chat at low reasoning effort for fast first words", () => {
  const { selection } = require("../../modules/bots/model.js");
  assert.equal(selection({},{ penechoSource:{ signedIn:() => true } }).effort,"low");
});
test("status, Routine creation and Canvas use the scoped project",async () => {
  const projects = [{ id:"a" },{ id:"b" }];
  const bot = { id:"p-a",scope:{ kind:"project",projectId:"a" } };
  const service = { summaryOfAsync:async p => ({ ...p,lines:[{ id:"1",at:1,running:true },{ id:"2",at:2,status:"done" }] }) };
  const schedules = { views:() => [],create:body => ({ id:"s",...body }) };
  const canvas = { open:(project,args) => [project.id,args.id] };
  const list = tools().botTools({ bot,projects,service,schedules,canvas });
  const run = (name,args) => list.find(t => t.name===name).run(args);
  const [snapshot] = (await run("status",{})).projects;
  assert.equal(snapshot.counts.running,1);
  assert.equal(snapshot.tasks[0].id,"2");
  assert.equal((await run("routine",{ do:"create",instructions:"check",when:{ every:"hour" } })).card.scheduleId,"s");
  assert.deepEqual(await run("canvas",{ do:"open",id:"file" }),["a","file"]);
  assert.ok(!tools().botTools({ bot:{ scope:{ kind:"all" } },projects }).some(t => t.name==="canvas"));
});
test("destructive synonyms require confirmation only on writes", () => {
  const { riskOf } = tools();
  for (const task of ["purge","drop","clear out","wipe","reset","truncate","清除","销毁","抹掉"]) {
    assert.equal(riskOf("task",{ task }),"delete",task);
  }
  assert.equal(riskOf("task",{ task:"force-push" }),"push");
  for (const [name,action] of [["status"],["find"],["routine","list"],["canvas","list"],["canvas","open"],["canvas","explain"],["task","overview"],["task","line"],["task","work"]]) {
    assert.equal(riskOf(name,{ do:action,text:"delete" },["delete"]),"");
  }
  assert.equal(riskOf("task",{ task:"build dropdown presets" }),"");
});
test("Routine off and on only change paused", async () => {
  const changes = [];
  const row = { project:"a",id:"s",name:"Morning" };
  const schedules = { views:() => [row],remove:() => assert.fail("deleted Routine"),
    update:(key,patch) => { changes.push([key,patch]); return Object.assign(row,patch); } };
  const routine = tools().botTools({ bot:{ scope:{ kind:"project",projectId:"a" } },projects:[{ id:"a" }],schedules }).find(tool => tool.name==="routine");
  for (const action of ["off","on"]) await routine.run({ do:action,id:"s" });
  assert.deepEqual(changes,[["s",{ paused:true }],["s",{ paused:false }]]);
});
test("project target matches unique visible name, ignores blank, and rejects foreign or duplicate names", async () => {
  const projects = [{ id:"a",name:"Alpha" },{ id:"b",name:"Beta" },{ id:"c",name:"Dup" },{ id:"d",name:"Dup" }];
  const one = tools().botTools({ bot:{ id:"p-a",scope:{ kind:"project",projectId:"a" } },projects,
    service:{ summaryOfAsync:async p => ({ ...p,lines:[] }) } }).find(t => t.name==="status");
  assert.equal((await one.run({ project:"alpha" })).projects[0].id,"a");
  assert.equal((await one.run({ project:"" })).projects[0].id,"a");
  assert.equal(one.project({ project:"Alpha" }),"a");
  await assert.rejects(one.run({ project:"Beta" }),{ code:"BOT_SCOPE" });
  await assert.rejects(one.run({ project:"a",projectId:"b" }),{ code:"BOT_SCOPE" });
  const all = tools().botTools({ bot:{ id:"penecho",scope:{ kind:"all" } },projects,
    service:{ summaryOfAsync:async p => ({ ...p,lines:[] }) } }).find(t => t.name==="status");
  await assert.rejects(all.run({ project:"Dup" }),{ code:"BOT_SCOPE" });
  assert.equal((await all.run({ project:"c" })).projects[0].id,"c");
});
test("explicit PenEcho preset stays selectable even when answers is false", () => {
  const { pickModel } = require("../../modules/bots/model.js");
  const p = { id:"pe",agent:"penecho",name:"PenEcho",available:true,answers:false };
  assert.equal(pickModel({ agent:"pe" },{ presets:{ get:() => p } }).backend,"direct");
});
test("create-line uses explicit bot.agent when set and falls back to autoPreset for Auto", async () => {
  const projects = [{ id:"a",name:"Alpha" }];
  const calls = [];
  const presets = { get:id => id === "preset-claude" ? { id,agent:"claude" } : null };
  const orchestrator = {
    autoPreset:() => ({ id:"preset-auto",kind:"build" }),
    call:async (p,input) => { calls.push(input); return { line:"new-task",work:"w1",started:true }; }
  };
  const explicitBot = { id:"p-a",scope:{ kind:"project",projectId:"a" },agent:"preset-claude" };
  const taskTool = tools().botTools({ bot:explicitBot,projects,service:{ presets },orchestrator }).find(t => t.name === "task");
  await taskTool.run({ do:"create-line",task:"Fix pill layout" });
  assert.equal(calls[0].agent,"preset-claude");
  assert.equal(calls[0].kind,"build");

  const autoBot = { id:"p-a",scope:{ kind:"project",projectId:"a" },agent:"" };
  const autoTool = tools().botTools({ bot:autoBot,projects,service:{ presets },orchestrator }).find(t => t.name === "task");
  await autoTool.run({ do:"create-line",task:"Fix pill layout" });
  assert.equal(calls[1].agent,"preset-auto");
});
test("task overview prioritizes active and newest Tasks and bounds large projects", async () => {
  const projects = [{ id:"a",name:"Alpha" }];
  const bot = { id:"p-a",scope:{ kind:"project",projectId:"a" } };
  const rawLines = [];
  const stateLines = [];
  for (let i = 1; i <= 120; i++) {
    const id = `task-${i}`;
    rawLines.push({
      ref:`PE-${i}`,line:id,title:`Task ${i}`,status:i <= 60 ? "ready" : "done",
      running:i === 12,questions:i === 25 ? ["Which branch?"] : undefined
    });
    stateLines.push({ id,lastActivityAt:i * 1000 });
  }
  const orchestrator = { call:async () => ({ project:"Alpha",lines:rawLines }) };
  const service = { stateOf:() => ({ lines:stateLines,backlog:[],landed:[] }) };
  const taskTool = tools().botTools({ bot,projects,service,orchestrator }).find(t => t.name === "task");
  const out = await taskTool.run({ do:"overview" });
  assert.equal(out.total,120);
  assert.equal(out.shown,40);
  assert.equal(out.truncated,true);
  assert.equal(out.lines.length,40);
  assert.deepEqual(out.lines.slice(0,2).map(l => l.line),["task-25","task-12"]);
  assert.deepEqual(out.lines.slice(2,5).map(l => l.line),["task-120","task-119","task-118"]);
  assert.ok(JSON.stringify(out).length < 10000);
  const narrow = await taskTool.run({ do:"overview",limit:10 });
  assert.equal(narrow.lines.length,10);
});
test("task line, task work and find bound oversized outputs for bots", async () => {
  const projects = [{ id:"a",name:"Alpha" }];
  const bot = { id:"p-a",scope:{ kind:"project",projectId:"a" } };
  const bigSteps = Array.from({ length:24 },(_,i) => ({ work:`w-${i + 1}`,summary:`Step ${i + 1}` }));
  const bigResult = "START-MARKER " + "x".repeat(25000) + " END-MARKER";
  const orchestrator = {
    call:async (_p,input) => input.do === "line"
      ? { ref:"PE-9",line:"big",steps:bigSteps }
      : { line:"big",work:"w-1",result:bigResult }
  };
  const list = tools().botTools({ bot,projects,service:{},orchestrator });
  const taskTool = list.find(t => t.name === "task");
  const lineOut = await taskTool.run({ do:"line",line:"big" });
  assert.equal(lineOut.truncated,true);
  assert.equal(lineOut.totalSteps,24);
  assert.equal(lineOut.steps[0].work,"w-1");
  assert.equal(lineOut.steps[2].omitted,8);
  assert.equal(lineOut.steps.at(-1).work,"w-24");

  const workOut = await taskTool.run({ do:"work",line:"big",work:"w-1" });
  assert.equal(workOut.truncated,true);
  assert.ok(workOut.result.length <= 12000);
  assert.match(workOut.result,/START-MARKER/);
  assert.match(workOut.result,/END-MARKER/);
  assert.match(workOut.result,/truncated/);

  const topics = Array.from({ length:30 },(_,i) => ({
    slug:`cloud-${i + 1}`,
    title:`Cloud task ${i + 1}`,
    doc:{
      front:{ id:`PE-${i + 1}` },
      steps:Array.from({ length:6 },(__,j) => ({ id:`a-${j}`,kind:"ask",label:`Ask ${j}`,when:`2026-12-19 10:0${j}`,text:`Deploy cloud release ${i + 1} item ${j}` }))
    }
  }));
  const findService = {
    store:{ scan:() => ({ topics }),exists:() => false },
    activity:null,
    stateOf:() => ({ lines:topics.map(t => ({ id:t.slug,status:"done",stations:[] })),backlog:[],landed:[] })
  };
  const findTool = tools().botTools({ bot,projects,service:findService,orchestrator }).find(t => t.name === "find");
  const [{ result:found }] = await findTool.run({ query:"cloud deploy" });
  assert.equal(found.lineCount,30);
  assert.equal(found.shown,12);
  assert.equal(found.truncated,true);
  assert.equal(found.lines.length,12);
  assert.ok(found.lines.every(g => g.hits.length <= 3));
});

test("parameterSchema and toolSpecs produce strict JSON Schemas aligned with direct defineTool", async () => {
  const { botTools, parameterSchema, toolSpecs } = tools();
  const { defineTool } = await import("@deepseek-ai/dsh-tools");
  const { textOutput } = await import("../../packages/agent-core/text.mjs");
  const projects = [{ id:"a", name:"Alpha" }];
  const bot = { id:"p-a", scope:{ kind:"project", projectId:"a" } };
  const list = botTools({ bot, projects });
  const specs = toolSpecs(list);
  assert.equal(specs.length, list.length);
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const spec = specs[i];
    assert.equal(spec.name, t.name);
    assert.equal(spec.description, t.description);
    assert.deepEqual(spec.inputSchema, parameterSchema(t.parameters));
    assert.equal(spec.inputSchema.type, "object");
    assert.equal(spec.inputSchema.additionalProperties, false);
    const direct = defineTool({ name:t.name, description:t.description, parameters:t.parameters, output:textOutput(), execute:() => "ok" });
    assert.deepEqual(Object.keys(spec.inputSchema.properties), Object.keys(direct.parameters.properties), `${t.name} property keys match`);
    assert.deepEqual(spec.inputSchema.required || [], direct.parameters.required || [], `${t.name} required keys match`);
    for (const [k, def] of Object.entries(t.parameters)) {
      const sp = spec.inputSchema.properties[k];
      const dp = direct.parameters.properties[k];
      if (def.type === "json") {
        assert.equal(sp.type, "object", `${t.name}.${k} json maps to object schema`);
        assert.equal(sp.additionalProperties, true);
      } else {
        assert.equal(sp.type, def.type, `${t.name}.${k} type`);
        assert.equal(dp.type, def.type, `${t.name}.${k} direct type`);
      }
      if (def.enum) {
        assert.deepEqual(sp.enum, def.enum, `${t.name}.${k} enum`);
        assert.deepEqual(dp.enum, def.enum, `${t.name}.${k} direct enum`);
      }
    }
  }
});

test("validateToolArgs enforces types, enums, nested objects, action-specific required fields, aliases, and rejects unknown flags", () => {
  const { botTools, validateToolArgs } = tools();
  const projects = [{ id:"a", name:"Alpha" }, { id:"b", name:"Beta" }];
  const bot = { id:"p-a", scope:{ kind:"project", projectId:"a" } };
  const list = botTools({ bot, projects });
  const byName = name => list.find(t => t.name === name);

  // Unknown / undeclared / filesystem path flags rejected
  for (const extra of [{ file:"/etc/passwd" }, { path:"/tmp/x.png" }, { botFiles:["/tmp/x.png"] }, { attached:["/tmp/x.png"] }, { approved:true }, { bogus:1 }]) {
    assert.throws(() => validateToolArgs(byName("task"), { do:"overview", ...extra }), { code:"BOT_INVALID_ARGS" });
  }
  // Non-object rejected
  assert.throws(() => validateToolArgs(byName("status"), null), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("status"), []), { code:"BOT_INVALID_ARGS" });

  // Project alias resolution and canonicalization
  const canonical = validateToolArgs(byName("task"), { projectId:"Alpha", do:"overview" });
  assert.equal(canonical.project, "a");
  assert.equal(canonical.projectId, undefined);
  assert.throws(() => validateToolArgs(byName("task"), { project:"b", do:"overview" }), { code:"BOT_SCOPE" });
  assert.throws(() => validateToolArgs(byName("task"), { project:"a", projectId:"b", do:"overview" }), { code:"BOT_SCOPE" });

  // Type & enum checks
  assert.throws(() => validateToolArgs(byName("task"), { do:"bogus" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("task"), { do:"overview", limit:"10" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("task"), { do:"create-line", task:"hi", run:"true" }), { code:"BOT_INVALID_ARGS" });

  // Action-specific required fields for task
  assert.throws(() => validateToolArgs(byName("task"), { do:"create-line" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("task"), { do:"create-line", task:"Build feature" }));
  assert.throws(() => validateToolArgs(byName("task"), { do:"add-task", task:"More work" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("task"), { do:"add-task", line:"x" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("task"), { do:"add-task", line:"x", task:"More work" }));
  for (const act of ["line", "stop", "retry", "review", "todo", "start-line"]) {
    assert.throws(() => validateToolArgs(byName("task"), { do:act }), { code:"BOT_INVALID_ARGS" }, `task ${act} needs line`);
  }
  assert.throws(() => validateToolArgs(byName("task"), { do:"work", line:"x" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("task"), { do:"work", line:"x", work:"w-1" }));
  assert.throws(() => validateToolArgs(byName("task"), { do:"status", line:"x" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("task"), { do:"status", line:"x", to:"pin" }));
  assert.throws(() => validateToolArgs(byName("task"), { do:"rename", line:"x" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("task"), { do:"rename", line:"x", title:"New title" }));

  // Nested answers validation for task answer
  assert.throws(() => validateToolArgs(byName("task"), { do:"answer", line:"x" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("task"), { do:"answer", line:"x", answers:["red"] }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("task"), { do:"answer", line:"x", answers:{ q1:{ nested:1 } } }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("task"), { do:"answer", line:"x", answers:{ q1:"red" } }));

  // Routine nested when & required fields
  assert.throws(() => validateToolArgs(byName("routine"), { do:"create", instructions:"check" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("routine"), { do:"create", instructions:"check", when:"daily" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("routine"), { do:"create", instructions:"check", when:{ every:"interval", minutes:-5 } }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("routine"), { do:"create", instructions:"check", when:{ every:"day", time:"09:00", extra:1 } }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("routine"), { do:"create", instructions:"check", when:{ every:"day", time:"09:00" } }));
  for (const act of ["update", "off", "on", "remove", "run"]) {
    assert.throws(() => validateToolArgs(byName("routine"), { do:act }), { code:"BOT_INVALID_ARGS" }, `routine ${act} needs id`);
    assert.doesNotThrow(() => validateToolArgs(byName("routine"), { do:act, scheduleId:"s1" }));
  }

  // find, note, canvas required fields
  assert.throws(() => validateToolArgs(byName("find"), {}), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(byName("find"), { query:"   " }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("find"), { query:"deploy" }));
  assert.throws(() => validateToolArgs(byName("note"), {}), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("note"), { text:"Remember this" }));
  assert.throws(() => validateToolArgs(byName("canvas"), { do:"open" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("canvas"), { do:"open", id:"c1" }));
  assert.throws(() => validateToolArgs(byName("canvas"), { do:"draw" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(byName("canvas"), { do:"draw", prompt:"architecture" }));
});

test("task tool forwards host-only botFiles via context and orchestrator forwards attached to createTopic and addAgentTask", async t => {
  const { botTools } = tools();
  const projects = [{ id:"a", name:"Alpha" }];
  const bot = { id:"p-a", scope:{ kind:"project", projectId:"a" } };
  const calls = [];
  const taskTool = botTools({
    bot,
    projects,
    service:{},
    orchestrator:{
      call:async (p, input, opts) => { calls.push({ p, input, opts }); return { line:"x", work:"w1", started:true }; }
    }
  }).find(x => x.name === "task");
  await taskTool.run({ do:"create-line", task:"Fix button" }, { botFiles:["/trusted/a.png"] });
  assert.deepEqual(calls[0].opts.botFiles, ["/trusted/a.png"]);
  assert.equal(calls[0].input.botFiles, undefined);

  // Real orchestrator ignores args.botFiles and forwards host-only opts.botFiles as attached
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "bot-orch-files-"));
  t.after(() => fs.rmSync(directory, { recursive:true, force:true }));
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const F = require("../../modules/projects/format.js");
  const preset = { id:"fake", agent:"fake", available:true };
  const doc = F.initialLine({ title:"Test", id:"x", steps:[F.askStep({ words:"hello" })] });
  const createTopicArgs = [], addAgentTaskArgs = [];
  const service = {
    presets:{ list:() => ({ presets:[preset] }), get:() => preset },
    createTopic:async (_p, body) => { createTopicArgs.push(body); return { slug:"x" }; },
    readDoc:() => doc,
    parsedDoc:() => F.parseLine(doc),
    begin:async () => {},
    startsNow:new Set(),
    key:() => "x",
    addAgentTask:async (_p, _s, body) => { addAgentTaskArgs.push(body); return { step:"w2", parallel:false }; },
    stateOf:() => ({ lines:[{ id:"x", stations:[] }] }),
    store:{ readText:() => ({ hash:"h" }) }
  };
  const orch = createOrchestrator({ service, directory });
  t.after(() => orch.close());
  await orch.call({ id:"a" }, { do:"create-line", task:"Fix button", kind:"build", agent:"fake", botFiles:["/evil/path.png"] }, { botFiles:["/trusted/img.png"] });
  assert.deepEqual(createTopicArgs[0].attached, ["/trusted/img.png"]);
  await orch.call({ id:"a" }, { do:"add-task", line:"x", task:"Follow up", kind:"build", agent:"fake", botFiles:["/evil/path.png"] }, { botFiles:["/trusted/img2.png"] });
  assert.deepEqual(addAgentTaskArgs[0].attached, ["/trusted/img2.png"]);
  // Without host botFiles, model-supplied args.botFiles is never forwarded
  await orch.call({ id:"a" }, { do:"create-line", task:"No files", kind:"build", agent:"fake", botFiles:["/evil/path.png"] }, {});
  assert.equal(createTopicArgs[1].attached, undefined);
});

test("task reply resolves reply items, skips risk confirmation, validates args/schema, and blocks confirm items", async () => {
  const { botTools, riskOf, validateToolArgs, parameterSchema, toolSpecs } = tools();
  const projects = [{ id:"a", name:"Alpha" }, { id:"b", name:"Beta" }];
  const bot = { id:"p-a", scope:{ kind:"project", projectId:"a" } };
  const replyItem = { key:"a/pe-2645/q:q1", kind:"reply", projectId:"a", line:"pe-2645", ref:"PE-2645", title:"Ask user", text:"Which port?" };
  const confirmApproval = { key:"a/pe-2646/req:r1", kind:"confirm", confirmOf:"approval", projectId:"a", line:"pe-2646", ref:"PE-2646", title:"Run shell", text:"Allow bash?", options:["Allow","Deny"], values:["allow","deny"] };
  const confirmGrill = { key:"a/pe-2647/step:work-1", kind:"confirm", confirmOf:"grill", projectId:"a", line:"pe-2647", ref:"PE-2647", title:"Grill review", text:"Go ahead?", options:["Go ahead"], values:["approve"] };
  const confirmProto = { key:"a/pe-2648/step:work-2", kind:"confirm", confirmOf:"prototype", projectId:"a", line:"pe-2648", ref:"PE-2648", title:"Prototype review", text:"Approve prototype?", options:["Approve and continue"], values:["approve"] };

  const resolveCalls = [];
  const orchCalls = [];
  const service = {
    stateOf:() => ({ lines:[replyItem,confirmApproval,confirmGrill,confirmProto].map(i => ({ id:i.line,code:i.ref })) }),
    heldWorks:() => [],
    parsedDocIfThere:() => ({ status:"waiting",steps:[] }),
    botPending:{
      list:() => ({ items:[replyItem, confirmApproval, confirmGrill, confirmProto], partial:false }),
      resolve:async (b, body, opts) => {
        resolveCalls.push({ bot:b, body, opts });
        return { ok:true, items:[] };
      },
    },
  };
  const orchestrator = {
    call:async (p, input) => {
      orchCalls.push({ p, input });
      return { ok:true, answered:1 };
    },
  };

  const list = botTools({ bot, projects, service, orchestrator });
  const taskTool = list.find(t => t.name === "task");

  // Schema & validation include reply action and key parameter
  const spec = toolSpecs(list).find(s => s.name === "task");
  assert.ok(spec.inputSchema.properties.do.enum.includes("reply"));
  assert.equal(spec.inputSchema.properties.key.type, "string");
  assert.deepEqual(spec.inputSchema, parameterSchema(taskTool.parameters));
  assert.throws(() => validateToolArgs(taskTool, { do:"reply", key:replyItem.key }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(taskTool, { do:"reply", text:"x" }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(taskTool, { do:"reply", key:replyItem.key, text:"x" }));

  // riskOf: reply never triggers confirmation even with destructive words
  assert.equal(riskOf("task", { do:"reply", key:replyItem.key, text:"delete everything" }, ["删除并推送"]), "");

  // Reply to a reply item forwards exact args and scoped projectIds to service.botPending.resolve
  const res = await taskTool.run({ do:"reply", key:replyItem.key, text:"x" });
  assert.deepEqual(res, { ok:true, items:[] });
  assert.equal(resolveCalls.length, 1);
  assert.equal(resolveCalls[0].bot, bot);
  assert.deepEqual(resolveCalls[0].body, { key:replyItem.key, kind:"reply", text:"x" });
  assert.deepEqual(resolveCalls[0].opts, { projectIds:["a"] });

  // rev and work the model saw go with the reply, so the server can refuse a stale one.
  await taskTool.run({ do:"reply", key:replyItem.key, text:"late", rev:"r-old", work:"work-1" });
  assert.deepEqual(resolveCalls.at(-1).body, { key:replyItem.key, kind:"reply", text:"late", rev:"r-old", work:"work-1" });
  resolveCalls.pop();

  // Reply to any confirm item (approval, grill, prototype) is refused with CONFIRM_NEEDS_CLICK
  for (const c of [confirmApproval, confirmGrill, confirmProto]) {
    await assert.rejects(
      taskTool.run({ do:"reply", key:c.key, text:"yes" }),
      { code:"CONFIRM_NEEDS_CLICK", status:409 }
    );
  }
  assert.equal(resolveCalls.length, 1, "resolve must not be called for confirm items");

  // Existing answer action targeting approval, grill, or prototype confirm items is refused
  await assert.rejects(
    taskTool.run({ do:"answer", line:"pe-2646", answer:"Allow" }),
    { code:"CONFIRM_NEEDS_CLICK", status:409 }
  );
  await assert.rejects(
    taskTool.run({ do:"answer", line:"PE-2646", answers:{ "approve-r1":"allow" } }),
    { code:"CONFIRM_NEEDS_CLICK", status:409 }
  );
  await assert.rejects(
    taskTool.run({ do:"answer", line:"pe-2647", answer:"Go ahead" }),
    { code:"CONFIRM_NEEDS_CLICK", status:409 }
  );
  await assert.rejects(
    taskTool.run({ do:"answer", line:"pe-2648", answer:"Approve and continue" }),
    { code:"CONFIRM_NEEDS_CLICK", status:409 }
  );
  assert.equal(orchCalls.length, 0, "orchestrator.call must not be called for confirm targets");

  // Normal answer on a reply-only line still works
  const ansRes = await taskTool.run({ do:"answer", line:"pe-2645", answer:"8080" });
  assert.equal(ansRes.ok, true);
  assert.equal(orchCalls.length, 1);

  // All-projects bot can call task reply without specifying project
  const allBot = { id:"penecho", scope:{ kind:"all" } };
  const allTask = botTools({ bot:allBot, projects, service, orchestrator }).find(t => t.name === "task");
  await allTask.run({ do:"reply", key:replyItem.key, text:"from-all" });
  assert.equal(resolveCalls.length, 2);
  assert.deepEqual(resolveCalls[1].body, { key:replyItem.key, kind:"reply", text:"from-all" });
  assert.deepEqual(resolveCalls[1].opts, { projectIds:["a", "b"] });
  // Explicit project narrows projectIds passed to resolve
  await allTask.run({ project:"a", do:"reply", key:replyItem.key, text:"from-a" });
  assert.deepEqual(resolveCalls[2].opts, { projectIds:["a"] });
  // Passing a mismatched project on all-projects bot is still rejected by scope
  await assert.rejects(
    allTask.run({ project:"b", do:"reply", key:replyItem.key, text:"wrong-proj" }),
    { code:"BOT_SCOPE" }
  );

  // Mixed line (both reply and approval confirm): answering the approval is refused, answering the reply question is allowed
  const mixedService = {
    ...service, stateOf:() => ({lines:[{ id:"mix",code:"PE-99" }]}),
    botPending:{
      list:() => ({
        items:[
          { key:"a/mix/q:q1", kind:"reply", projectId:"a", line:"mix", ref:"PE-99", title:"Mix", text:"Which color?", options:["red","blue"], values:["red","blue"], work:"work-1" },
          { key:"a/mix/req:r9", kind:"confirm", confirmOf:"approval", projectId:"a", line:"mix", ref:"PE-99", title:"Mix", text:"Allow rm?", options:["Allow","Deny"], values:["allow","deny"], work:"work-1" },
        ],
        partial:false,
      }),
      resolve:async () => ({ ok:true, items:[] }),
    },
  };
  const mixedTask = botTools({ bot, projects, service:mixedService, orchestrator }).find(t => t.name === "task");
  await assert.rejects(mixedTask.run({ do:"answer", line:"mix", answer:"Allow" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  await assert.rejects(mixedTask.run({ do:"answer", line:"mix", answers:{ "approve-r9":"allow" } }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  assert.equal((await mixedTask.run({ do:"answer", line:"mix", answers:{ q1:"red" } })).ok, true);

  // Real createBotPending integration: reply delivers via service.answer, approval rejects with CONFIRM_NEEDS_CLICK, missing key returns NOT_PENDING
  const { createBotPending } = require("../../modules/bots/pending.js");
  const answerCalls = [];
  const state = {
    lines:[
      {
        id:"wait-line",
        ref:"PE-2645",
        title:"Wait line",
        status:"waiting",
        why:"Send a test message",
        stations:[{ id:"work-1", kind:"work", state:"wait", who:"codex" }],
      },
      {
        id:"perm-line",
        ref:"PE-2646",
        title:"Perm line",
        status:"waiting",
        stations:[{ id:"work-1", kind:"work", state:"wait", who:"codex" }],
      },
    ],
  };
  const realService = {
    store:{ projects:[{ id:"a", name:"Alpha" }] },
    states:new Map([["a", { state }]]),
    heldWorks:(_p, slug) => slug === "perm-line"
      ? [{ stepId:"work-1", launchId:"L1", pendingRequests:new Map([["r1", { id:"r1", requestType:"approval", toolName:"bash", toolInput:"npm test", options:["Allow","Deny"], optionValues:["allow","deny"] }]]) }]
      : [],
    answer:async (...a) => { answerCalls.push(a); return { ok:true }; },
  };
  realService.botPending = createBotPending({ service:realService });
  const realTask = botTools({ bot, projects:[{ id:"a", name:"Alpha" }], service:realService, orchestrator }).find(t => t.name === "task");
  const realReply = await realTask.run({ do:"reply", key:"a/wait-line/q:__waiting__", text:"hello PE-2645" });
  assert.equal(realReply.ok, true);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][1], "wait-line");
  assert.equal(answerCalls[0][2], "__waiting__");
  assert.equal(answerCalls[0][3], "hello PE-2645");
  await assert.rejects(
    realTask.run({ do:"reply", key:"a/perm-line/req:work-1:r1", text:"allow" }),
    { code:"CONFIRM_NEEDS_CLICK", status:409 }
  );
  await assert.rejects(
    realTask.run({ do:"reply", key:"a/missing/q:none", text:"hi" }),
    { code:"NOT_PENDING", status:404 }
  );
  assert.equal(answerCalls.length, 1);
});

// Review finding 3: the legacy task answer guard must not depend on the capped, possibly partial display list.
// It reads the one Task's live requests and wait steps, and refuses when that read fails.
test("task answer refuses a held approval or a bare go-ahead step even when the pending list is partial, and fails closed", async () => {
  const { botTools } = tools();
  const projects = [{ id:"a", name:"Alpha" }];
  const bot = { id:"p-a", scope:{ kind:"project", projectId:"a" } };
  const orchCalls = [];
  const orchestrator = { call:async (p, input) => { orchCalls.push(input); return { ok:true }; } };
  const approvalRun = { stepId:"work-1", pendingRequests:new Map([["r51", { id:"r51", requestType:"approval", questions:[{ id:"approve-r51", text:"Allow?" }] }]]) };
  const docs = {
    approval51:{ isLine:true, status:"working", steps:[{ id:"work-1", kind:"work", done:false }] },
    gate:{ isLine:true, status:"waiting", steps:[{ id:"work-1", kind:"grill", wait:true, done:false }] },
    grillAsks:{ isLine:true, status:"waiting", steps:[{ id:"work-1", kind:"grill", wait:true, done:false }] },
    plain:{ isLine:true, status:"waiting", steps:[{ id:"work-1", kind:"work", done:false }] },
  };
  const service = {
    botPending:{ list:() => ({ items:[], partial:true }), resolve:async () => ({ ok:true, items:[] }) },
    stateOf:() => ({lines:Object.keys(docs).map(id => ({id}))}),
    heldWorks:(p, slug) => slug === "approval51" ? [approvalRun] : [],
    parsedDocIfThere:(p, slug) => docs[slug] || null,
    lineQuestionsState:(p, slug) => ({ allQuestions:slug === "grillAsks" ? [{ id:"q1", text:"Which port?", ticked:false }] : [] }),
  };
  const task = botTools({ bot, projects, service, orchestrator }).find(t => t.name === "task");
  await assert.rejects(task.run({ do:"answer", line:"approval51", answers:{ "approve-r51":"allow" } }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  await assert.rejects(task.run({ do:"answer", line:"approval51", answer:"yes" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  await assert.rejects(task.run({ do:"answer", line:"gate", answer:"Go ahead" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  assert.equal(orchCalls.length, 0);
  // A grill step that asks questions is answered as usual, and so is a plain waiting Task.
  assert.equal((await task.run({ do:"answer", line:"grillAsks", answer:"8080" })).ok, true);
  assert.equal((await task.run({ do:"answer", line:"plain", answer:"8080" })).ok, true);
  assert.equal(orchCalls.length, 2);
  // When the Task cannot be read, the answer is refused rather than let through.
  const broken = { ...service, heldWorks:() => { throw new Error("boom"); } };
  const brokenTask = botTools({ bot, projects, service:broken, orchestrator }).find(t => t.name === "task");
  await assert.rejects(brokenTask.run({ do:"answer", line:"plain", answer:"8080" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  assert.equal(orchCalls.length, 2);
});

test("legacy task answer resolves ref aliases and fails closed on partial, null, missing or malformed reads", async () => {
  const { botTools } = tools();
  const projects = [{ id:"a", name:"Alpha" }];
  const bot = { id:"p-a", scope:{ kind:"project", projectId:"a" } };
  const orchCalls = [];
  const orchestrator = { call:async (p, input) => { orchCalls.push({ p, input }); return { ok:true }; } };
  const approvalRun = { stepId:"work-1", pendingRequests:new Map([["r51", { id:"r51", requestType:"approval", questions:[{ id:"approve-r51", text:"Allow?" }] }]]) };
  const objApprovalRun = { stepId:"work-2", pendingRequests:{ r52:{ id:"r52", approval:true } } };
  const docs = {
    approval51:{ isLine:true, status:"working", steps:[{ id:"work-1", kind:"work", done:false }] },
    approvalObj:{ isLine:true, status:"working", steps:[{ id:"work-2", kind:"work", done:false }] },
    gate:{ isLine:true, status:"waiting", steps:[{ id:"work-1", kind:"grill", wait:true, done:false }] },
    protoGate:{ isLine:true, status:"waiting", steps:[{ id:"work-1", kind:"prototype", wait:true, done:false }] },
    plain:{ isLine:true, status:"waiting", steps:[{ id:"work-1", kind:"work", done:false }] },
  };
  const projectState = {
    lines:[
      { id:"approval51", code:"PE-999", status:"working", stations:[] },
      { id:"approvalObj", code:"PE-995", status:"working", stations:[] },
      { id:"gate", code:"PE-998", status:"waiting", stations:[{ id:"work-1", kind:"grill", wait:true, state:"wait" }] },
      { id:"protoGate", code:"PE-997", status:"waiting", stations:[{ id:"work-1", kind:"prototype", wait:true, state:"wait" }] },
      { id:"plain", code:"PE-996", status:"waiting", stations:[{ id:"work-1", kind:"work", state:"wait" }] },
    ],
  };

  // Alias targeting with partial pending list resolves via stateOf and blocks approvals & grill/prototype gates
  const stateOfService = {
    botPending:{ list:() => ({ items:[], partial:true }), resolve:async () => ({ ok:true, items:[] }) },
    stateOf:() => projectState,
    heldWorks:(_p, slug) => slug === "approval51" ? [approvalRun] : (slug === "approvalObj" ? [objApprovalRun] : []),
    parsedDocIfThere:(_p, slug) => docs[slug] || null,
    lineQuestionsState:() => ({ allQuestions:[] }),
  };
  const aliasTask = botTools({ bot, projects, service:stateOfService, orchestrator }).find(t => t.name === "task");
  await assert.rejects(aliasTask.run({ do:"answer", line:"PE-999", answers:{ "approve-r51":"allow" } }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  await assert.rejects(aliasTask.run({ do:"answer", line:"pe-999", answer:"Allow" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  await assert.rejects(aliasTask.run({ do:"answer", line:"PE-995", answer:"Allow" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  await assert.rejects(aliasTask.run({ do:"answer", line:"PE-998", answer:"Go ahead" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  await assert.rejects(aliasTask.run({ do:"answer", line:"PE-997", answer:"Approve and continue" }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  assert.equal(orchCalls.length, 0);

  // Alias to a plain reply task still works when authoritative reads affirmatively confirm no click-only wait
  assert.equal((await aliasTask.run({ do:"answer", line:"PE-996", answer:"8080" })).ok, true);
  assert.equal(orchCalls.length, 1);

  assert.equal(orchCalls[0].input.line, "plain");

  // Alias targeting also resolves from in-memory states cache when stateOf is absent
  const cachedStateService = {
    ...stateOfService,
    stateOf:undefined,
    states:new Map([["a", { state:projectState }]]),
  };
  const cachedTask = botTools({ bot, projects, service:cachedStateService, orchestrator }).find(t => t.name === "task");
  await assert.rejects(cachedTask.run({ do:"answer", line:"PE-999", answers:{ "approve-r51":"allow" } }), { code:"CONFIRM_NEEDS_CLICK", status:409 });
  assert.equal(orchCalls.length, 1);

  // Unresolved ref alias without stateOf/states fails closed (parsedDocIfThere returns null)
  const noStateService = { ...stateOfService, stateOf:undefined, states:undefined };
  const noStateTask = botTools({ bot, projects, service:noStateService, orchestrator }).find(t => t.name === "task");
  await assert.rejects(noStateTask.run({ do:"answer", line:"PE-999", answers:{ "approve-r51":"allow" } }), { code:"CONFIRM_NEEDS_CLICK", status:409 });

  // Null, missing, malformed, or throwing authoritative reads all fail closed
  const replyItem = { key:"a/plain/q:q1", kind:"reply", projectId:"a", line:"plain", ref:"PE-996", title:"Plain", text:"Which port?" };
  const failClosedCases = [
    ["missing readers despite complete list", {
      botPending:{ list:() => ({ items:[replyItem], partial:false }) },
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["null heldWorks & parsedDocIfThere + partial list", {
      botPending:{ list:() => ({ items:[], partial:true }) },
      heldWorks:() => null,
      parsedDocIfThere:() => null,
    }, { do:"answer", line:"plain", answers:{ "approve-r1":"allow" } }],
    ["null parsedDocIfThere even with complete display list", {
      botPending:{ list:() => ({ items:[replyItem], partial:false }) },
      heldWorks:() => [],
      parsedDocIfThere:() => null,
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["missing parsedDocIfThere when heldWorks exists", {
      botPending:{ list:() => ({ items:[replyItem], partial:false }) },
      heldWorks:() => [],
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["missing heldWorks when parsedDocIfThere exists", {
      botPending:{ list:() => ({ items:[replyItem], partial:false }) },
      parsedDocIfThere:() => docs.plain,
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["malformed pendingRequests on live run", {
      botPending:{ list:() => ({ items:[], partial:true }) },
      heldWorks:() => [{ stepId:"work-1", pendingRequests:"corrupt" }],
      parsedDocIfThere:() => docs.plain,
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["missing lineQuestionsState on waiting grill step", {
      botPending:{ list:() => ({ items:[], partial:true }) },
      heldWorks:() => [],
      parsedDocIfThere:() => docs.gate,
    }, { do:"answer", line:"gate", answer:"Go ahead" }],
    ["null lineQuestionsState on waiting grill step", {
      botPending:{ list:() => ({ items:[], partial:true }) },
      heldWorks:() => [],
      parsedDocIfThere:() => docs.gate,
      lineQuestionsState:() => null,
    }, { do:"answer", line:"gate", answer:"Go ahead" }],
    ["throwing stateOf", {
      botPending:{ list:() => ({ items:[replyItem], partial:false }) },
      stateOf:() => { throw new Error("disk error"); },
      heldWorks:() => [],
      parsedDocIfThere:() => docs.plain,
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["empty service with no readers and no botPending", {}, { do:"answer", line:"plain", answer:"8080" }],
    ["no authoritative readers and partial pending list", {
      botPending:{ list:() => ({ items:[replyItem], partial:true }) },
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["no authoritative readers and omitted partial flag", {
      botPending:{ list:() => ({ items:[replyItem] }) },
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["no authoritative readers and throwing botPending.list", {
      botPending:{ list:() => { throw new Error("boom"); } },
    }, { do:"answer", line:"plain", answer:"8080" }],
    ["no authoritative readers and empty complete list (no affirmative reply item)", {
      botPending:{ list:() => ({ items:[], partial:false }) },
    }, { do:"answer", line:"PE-999", answers:{ "approve-r1":"allow" } }],
  ];
  for (const [label, svc, args] of failClosedCases) {
    const t = botTools({ bot, projects, service:{ stateOf:() => projectState, ...svc }, orchestrator }).find(x => x.name === "task");
    await assert.rejects(t.run(args), { code:"CONFIRM_NEEDS_CLICK", status:409 }, label);
  }
  assert.equal(orchCalls.length, 1, "no fail-closed case may reach orchestrator.call");
});

test("task reply guards explicit project scope beyond 50 items and passes projectIds to resolve even if list fails", async () => {
  const { botTools } = tools();
  const { createBotPending } = require("../../modules/bots/pending.js");
  const projects = [{ id:"a", name:"Alpha" }, { id:"b", name:"Beta" }];
  const allBot = { id:"penecho", scope:{ kind:"all" } };
  const answerCalls = [];
  const linesA = Array.from({ length:51 }, (_, i) => ({
    id:`wait-${i}`,
    ref:`PE-${1000 + i}`,
    title:`Wait ${i}`,
    status:"waiting",
    why:`Need input ${i}`,
    statusAt:1000 + i,
    stations:[{ id:"work-1", kind:"work", state:"wait", who:"codex" }],
  }));
  const realService = {
    store:{ projects },
    states:new Map([
      ["a", { state:{ lines:linesA } }],
      ["b", { state:{ lines:[] } }],
    ]),
    heldWorks:() => [],
    answer:async (...a) => { answerCalls.push(a); return { ok:true }; },
  };
  const realPending = createBotPending({ service:realService });
  const listed = realPending.list(allBot);
  assert.equal(listed.items.length, 50);
  assert.equal(listed.partial, true);
  const omittedKey = "a/wait-50/q:__waiting__";
  assert.ok(!listed.items.some(item => item.key === omittedKey), "51st item must be omitted from the capped display list");

  const resolveOpts = [];
  realService.botPending = {
    list:(b) => realPending.list(b),
    resolve:async (b, body, opts) => {
      resolveOpts.push({ body, opts });
      return realPending.resolve(b, body, opts);
    },
  };
  const allTask = botTools({ bot:allBot, projects, service:realService, orchestrator:{} }).find(t => t.name === "task");

  // Explicit project:"b" with omitted 51st key from project:"a" must be rejected by scope
  await assert.rejects(
    allTask.run({ project:"b", do:"reply", key:omittedKey, text:"hijack" }),
    { code:"BOT_SCOPE", status:400 }
  );
  assert.equal(answerCalls.length, 0);
  assert.equal(resolveOpts.length, 0);

  // Same rejection even when display-list read throws
  const brokenListService = {
    ...realService,
    botPending:{
      list:() => { throw new Error("list failed"); },
      resolve:async (b, body, opts) => {
        resolveOpts.push({ body, opts });
        return realPending.resolve(b, body, opts);
      },
    },
  };
  const brokenListTask = botTools({ bot:allBot, projects, service:brokenListService, orchestrator:{} }).find(t => t.name === "task");
  await assert.rejects(
    brokenListTask.run({ project:"b", do:"reply", key:omittedKey, text:"hijack" }),
    { code:"BOT_SCOPE", status:400 }
  );
  assert.equal(answerCalls.length, 0);

  // Explicit matching project:"a" for the omitted 51st key succeeds and passes { projectIds:["a"] }
  const okA = await allTask.run({ project:"a", do:"reply", key:omittedKey, text:"valid-51" });
  assert.equal(okA.ok, true);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][0].id, "a");
  assert.equal(answerCalls[0][1], "wait-50");
  assert.deepEqual(resolveOpts.at(-1).opts, { projectIds:["a"] });

  // Unconstrained all-projects reply passes all visible projectIds
  const okAll = await allTask.run({ do:"reply", key:"a/wait-49/q:__waiting__", text:"valid-49" });
  assert.equal(okAll.ok, true);
  assert.deepEqual(resolveOpts.at(-1).opts, { projectIds:["a", "b"] });
});

test("watch tool schema, array parameters, MCP/Direct discovery, validation, normalization, riskOf and scope", async t => {
  const { botTools, parameterSchema, toolSpecs, validateToolArgs, isReadOnlyCall, riskOf } = tools();
  const { openBotMcp } = require("../../modules/bots/tool-mcp.js");
  const { inputSchemaToDshParameters } = await import("../../modules/bots/direct-session.mjs");
  const { defineTool } = await import("@deepseek-ai/dsh-tools");
  const { textOutput } = await import("../../packages/agent-core/text.mjs");

  const projects = [{ id:"a", name:"Alpha" }, { id:"b", name:"Beta" }];
  const watches = new Map();
  let seq = 0;
  const monitors = {
    calls:[],
    list(bot) {
      this.calls.push({ fn:"list", botId:bot.id });
      return [...watches.values()].filter(w => w.botId === bot.id && !w.ended);
    },
    async create(bot, input, opts) {
      this.calls.push({ fn:"create", botId:bot.id, input, projects:opts?.projects?.map(p => p.id) });
      const id = `w_${++seq}`;
      const watch = { id, botId:bot.id, lines:input.lines, minutes:input.minutes ?? 2, name:input.name || "", lang:input.lang || "", state:"active", ended:false };
      watches.set(id, watch);
      const snapshot = { total:input.lines.length, running:input.lines.length, blocked:0, complete:0, pending:0, allComplete:false };
      const card = { type:"watch", watchId:id, projectId:opts?.projects?.[0]?.id || "", title:input.lines.join("、"), detail:"每 2 分钟汇报", minutes:watch.minutes, count:input.lines.length, state:"active", done:"" };
      return { watch, snapshot, card };
    },
    async update(bot, id, patch, opts) {
      this.calls.push({ fn:"update", botId:bot.id, id, patch, projects:opts?.projects?.map(p => p.id) });
      const watch = watches.get(id);
      if (!watch || watch.botId !== bot.id) throw Object.assign(new Error("Watch not found."), { code:"BOT_NOT_FOUND", status:404 });
      Object.assign(watch, patch);
      const snapshot = { total:watch.lines.length, running:watch.lines.length, blocked:0, complete:0, pending:0, allComplete:false };
      const card = { type:"watch", watchId:id, projectId:opts?.projects?.[0]?.id || "", title:watch.lines.join("、"), detail:`每 ${watch.minutes} 分钟汇报`, minutes:watch.minutes, count:watch.lines.length, state:watch.state, done:"" };
      return { watch, snapshot, card };
    },
    async setPaused(bot, id, paused) {
      this.calls.push({ fn:"setPaused", botId:bot.id, id, paused });
      const watch = watches.get(id);
      if (!watch || watch.botId !== bot.id) throw Object.assign(new Error("Watch not found."), { code:"BOT_NOT_FOUND", status:404 });
      watch.state = paused ? "paused" : "active";
      const card = { type:"watch", watchId:id, projectId:"a", title:watch.lines.join("、"), detail:"paused/active", minutes:watch.minutes, count:watch.lines.length, state:watch.state, done:"" };
      return { watch, card };
    },
    async reportNow(bot, id) {
      this.calls.push({ fn:"reportNow", botId:bot.id, id });
      const watch = watches.get(id);
      if (!watch || watch.botId !== bot.id) throw Object.assign(new Error("Watch not found."), { code:"BOT_NOT_FOUND", status:404 });
      const snapshot = { total:watch.lines.length, running:watch.lines.length, blocked:0, complete:0, pending:0, allComplete:false };
      return { watch, snapshot, message:{ id:"m-rep", role:"notice", text:"progress" } };
    },
  };

  // parameterSchema supports array type
  const arrSchema = parameterSchema({
    lines:{ type:"array", items:"string", description:"Task refs" },
    nums:{ type:"array", items:"number" },
    def:{ type:"array" },
  });
  assert.deepEqual(arrSchema.properties.lines, { type:"array", items:{ type:"string" }, description:"Task refs" });
  assert.deepEqual(arrSchema.properties.nums, { type:"array", items:{ type:"number" } });
  assert.deepEqual(arrSchema.properties.def, { type:"array", items:{ type:"string" } });

  // watch registered only when monitors provided and scope.kind !== "canvases"
  const projBot = { id:"p-a", scope:{ kind:"project", projectId:"a" } };
  const allBot = { id:"penecho", scope:{ kind:"all" } };
  const canvasBot = { id:"canvases", scope:{ kind:"canvases" } };
  assert.ok(!botTools({ bot:projBot, projects }).some(x => x.name === "watch"));
  assert.ok(!botTools({ bot:canvasBot, projects, monitors }).some(x => x.name === "watch"));
  const projList = botTools({ bot:projBot, projects, monitors });
  const allList = botTools({ bot:allBot, projects, monitors });
  assert.ok(projList.some(x => x.name === "watch"));
  assert.ok(allList.some(x => x.name === "watch"));

  // routine description directs monitoring requests to watch
  const routineTool = projList.find(x => x.name === "routine");
  assert.match(routineTool.description, /watch/i);

  // toolSpecs produces valid JSON Schema for watch, discoverable via MCP/ACP and Direct
  const specs = toolSpecs(projList);
  const watchSpec = specs.find(s => s.name === "watch");
  assert.ok(watchSpec);
  assert.equal(watchSpec.inputSchema.type, "object");
  assert.equal(watchSpec.inputSchema.additionalProperties, false);
  assert.deepEqual(watchSpec.inputSchema.required, ["do"]);
  assert.deepEqual(watchSpec.inputSchema.properties.do.enum, ["list", "create", "update", "off", "on", "report"]);
  assert.deepEqual(watchSpec.inputSchema.properties.lines, { type:"array", items:{ type:"string" } });
  assert.deepEqual(watchSpec.inputSchema.properties.lang.enum, ["zh", "en"]);
  assert.equal(watchSpec.inputSchema.properties.minutes.type, "number");

  // Direct channel schema conversion succeeds without error
  const dshParams = inputSchemaToDshParameters(watchSpec.inputSchema);
  const directTool = defineTool({ name:watchSpec.name, description:watchSpec.description, parameters:dshParams, output:textOutput(), execute:() => "ok" });
  assert.equal(directTool.name, "watch");

  // MCP / ACP channel discovery exposes watch with array items schema
  const mcp = await openBotMcp({ specs, invoke:async () => ({ kind:"read", value:{} }) });
  t.after(() => mcp.close());
  const initRes = await fetch(mcp.url, {
    method:"POST",
    headers:{ ...mcp.headers, "content-type":"application/json" },
    body:JSON.stringify({ jsonrpc:"2.0", id:1, method:"initialize", params:{} }),
  });
  const sid = initRes.headers.get("mcp-session-id");
  const listRes = await fetch(mcp.url, {
    method:"POST",
    headers:{ ...mcp.headers, "content-type":"application/json", "mcp-session-id":sid },
    body:JSON.stringify({ jsonrpc:"2.0", id:2, method:"tools/list", params:{} }),
  });
  const mcpTools = (await listRes.json()).result.tools;
  const mcpWatch = mcpTools.find(x => x.name === "watch");
  assert.deepEqual(mcpWatch.inputSchema.properties.lines, { type:"array", items:{ type:"string" } });

  // isReadOnlyCall & riskOf
  assert.equal(isReadOnlyCall("watch", { do:"list" }), true);
  for (const act of ["create", "update", "off", "on", "report"]) {
    assert.equal(isReadOnlyCall("watch", { do:act }), false);
    assert.equal(riskOf("watch", { do:act, name:"删除并部署发布", lines:["PE-2644"] }, ["监控部署和删除任务 PE-2644，合并推送并付款"]), "");
  }

  // validateToolArgs: lines normalization, minutes bounds, required ids
  const watchTool = projList.find(x => x.name === "watch");
  const vArr = validateToolArgs(watchTool, { do:"create", lines:["PE-2644", " PE-2645 ", "PE-2644", ""], minutes:2 });
  assert.deepEqual(vArr.lines, ["PE-2644", "PE-2645"]);
  assert.equal(vArr.minutes, 2);

  const vStr = validateToolArgs(watchTool, { do:"create", line:"PE-2644, PE-2645，PE-2646  PE-2644", minutes:2 });
  assert.deepEqual(vStr.lines, ["PE-2644", "PE-2645", "PE-2646"]);
  assert.equal(vStr.line, undefined);

  const vMerged = validateToolArgs(watchTool, { do:"create", lines:["PE-2644"], line:"PE-2645, PE-2644" });
  assert.deepEqual(vMerged.lines, ["PE-2644", "PE-2645"]);

  assert.throws(() => validateToolArgs(watchTool, { do:"create" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(watchTool, { do:"create", lines:[], line:"  , ， " }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(watchTool, { do:"create", lines:"PE-2644" }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(watchTool, { do:"create", lines:[123] }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(watchTool, { do:"create", lines:["PE-2644"], minutes:0 }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(watchTool, { do:"create", lines:["PE-2644"], minutes:-2 }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(watchTool, { do:"create", lines:["PE-2644"], minutes:1.5 }), { code:"BOT_INVALID_ARGS" });
  assert.throws(() => validateToolArgs(watchTool, { do:"create", lines:["PE-2644"], minutes:1441 }), { code:"BOT_INVALID_ARGS" });
  assert.doesNotThrow(() => validateToolArgs(watchTool, { do:"create", lines:["PE-2644"], minutes:1 }));
  assert.doesNotThrow(() => validateToolArgs(watchTool, { do:"create", lines:["PE-2644"], minutes:1440 }));
  for (const act of ["update", "off", "on", "report"]) {
    assert.throws(() => validateToolArgs(watchTool, { do:act }), { code:"BOT_INVALID_ARGS" });
  }

  // Return shapes for list/create/update/off/on/report
  const created = await watchTool.run({ do:"create", lines:["PE-2644", "PE-2645"], minutes:2, lang:"zh" });
  assert.equal(created.watch.id, "w_1");
  assert.equal(created.snapshot.total, 2);
  assert.equal(created.card.type, "watch");
  assert.equal(created.card.watchId, "w_1");

  const listed = await watchTool.run({ do:"list" });
  assert.equal(listed.watches.length, 1);
  assert.equal(listed.watches[0].id, "w_1");

  const updated = await watchTool.run({ do:"update", watchId:"w_1", minutes:5 });
  assert.equal(updated.watch.minutes, 5);
  assert.equal(updated.card.type, "watch");
  assert.ok(updated.snapshot);

  const offRes = await watchTool.run({ do:"off", id:"w_1" });
  assert.equal(offRes.watch.state, "paused");
  assert.equal(offRes.card.state, "paused");
  assert.equal(Object.hasOwn(offRes, "snapshot"), false);

  const onRes = await watchTool.run({ do:"on", watchId:"w_1" });
  assert.equal(onRes.watch.state, "active");
  assert.equal(onRes.card.state, "active");

  const repRes = await watchTool.run({ do:"report", id:"w_1" });
  assert.deepEqual(repRes, { watch:repRes.watch, snapshot:repRes.snapshot, reported:true });
  assert.equal(repRes.card, undefined);

  // scope.kind === "all" bot resolves across visible projects without project arg, but cannot operate another bot's watchId
  const allWatch = allList.find(x => x.name === "watch");
  const allCreated = await allWatch.run({ do:"create", line:"PE-2644, PE-2645", minutes:2 });
  assert.equal(allCreated.watch.botId, "penecho");
  assert.deepEqual(monitors.calls.at(-1).projects, ["a", "b"]);
  await assert.rejects(allWatch.run({ do:"off", watchId:"w_1" }), { code:"BOT_NOT_FOUND" });
  await assert.rejects(allWatch.run({ do:"report", id:"w_1" }), { code:"BOT_NOT_FOUND" });
  await assert.rejects(allWatch.run({ do:"create", project:"missing", lines:["PE-2644"] }), { code:"BOT_SCOPE" });
});
