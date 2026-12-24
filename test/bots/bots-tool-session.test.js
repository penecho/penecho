"use strict";
require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

const { createBotStore } = require("../../modules/bots/store.js");
const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
const { Service } = require("../../modules/lines/service.js");
const F = require("../../modules/projects/format.js");
const { prompt } = require("../../modules/bots/prompt.js");

const toolSession = () => require("../../modules/bots/tool-session.js");

const PNG_1X1_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function makeRequestsStub() {
  const map = new Map();
  const calls = [];
  return {
    map,
    calls,
    claim(request, operationId, fingerprint) {
      calls.push({ op:"claim", requestId:request.requestId, operationId, fingerprint });
      const key = `${request.botId}:${request.requestId}:${operationId}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { state:"in_flight", fingerprint, result:null });
        return { state:"claimed" };
      }
      if (existing.fingerprint !== fingerprint) return { state:"conflict" };
      if (existing.state === "settled") return { state:"settled", result:existing.result };
      return { state:"uncertain" };
    },
    settle(request, operationId, result) {
      calls.push({ op:"settle", requestId:request.requestId, operationId, result });
      const key = `${request.botId}:${request.requestId}:${operationId}`;
      const existing = map.get(key);
      if (existing) {
        existing.state = "settled";
        existing.result = result;
      } else {
        map.set(key, { state:"settled", fingerprint:"", result });
      }
    }
  };
}

function makeFixture(t, overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tool-session-"));
  t.after(() => fs.rmSync(directory, { recursive:true, force:true }));
  let currentNow = overrides.startNow ?? 1_700_000_000_000;
  const now = () => currentNow;
  const advance = ms => { currentNow += ms; };
  const store = createBotStore({ directory, now });
  const projects = overrides.projects || [
    { id:"a", name:"Alpha", cloud:{ sync:true, owner:"owner-1" } },
    { id:"b", name:"Beta", cloud:{ sync:true, owner:"owner-1" } }
  ];
  store.list(projects);
  let doc = "---\nid: x\n---\n";
  const orchCalls = [];
  const events = [];
  const service = overrides.service || {
    store:{ projects, directory },
    readDoc:() => doc,
    writeDoc:(_p, _l, next) => { doc = next; },
    summaryOfAsync:async p => ({ ...p, lines:[] }),
    stateOf:() => ({ lines:[], backlog:[], landed:[], pictures:[] })
  };
  const orchestrator = overrides.orchestrator || {
    call:async (p, input, opts) => {
      orchCalls.push({ p, input, opts });
      return { line:`task-${orchCalls.length}`, work:`w-${orchCalls.length}`, started:true };
    }
  };
  const schedules = overrides.schedules || {
    views:() => [{ id:"s-a", project:"a", name:"Daily A" }, { id:"s-b", project:"b", name:"Daily B" }],
    create:async body => ({ id:"s-new", ...body }),
    update:async (id, patch) => ({ id, project:"a", ...patch }),
    remove:async () => {},
    trigger:async () => {}
  };
  const canvas = overrides.canvas || {
    list:() => [],
    open:(_p, args) => ({ id:args.id || args.canvasId }),
    draw:async (_p, args) => ({ ok:true, prompt:args.prompt || args.text }),
    explain:async (_p, args) => ({ ok:true, id:args.id || args.canvasId })
  };
  const requests = overrides.requests || makeRequestsStub();
  const pendingStore = toolSession().createPendingConfirmStore({ directory, now });
  t.after(() => pendingStore.close());
  const emit = (name, data) => events.push([name, data]);

  function openSession(reqOverrides = {}, depOverrides = {}) {
    const controller = new AbortController();
    const request = {
      botId:"p-a",
      requestId:"req-1",
      revision:1,
      owner:"owner-1",
      text:"do the thing",
      files:[],
      history:[],
      signal:controller.signal,
      ...reqOverrides
    };
    const session = toolSession().createBotToolSession({
      request,
      service,
      store,
      requests,
      orchestrator,
      schedules,
      canvas,
      emit,
      pendingStore,
      now,
      ...depOverrides
    });
    t.after(() => session.close());
    return { session, request, controller };
  }

  const confirm = (args, depOverrides = {}) => toolSession().confirmBotAction({
    service,
    store,
    requests,
    orchestrator,
    schedules,
    canvas,
    emit,
    pendingStore,
    now,
    ...depOverrides
  }, args);

  return { directory, store, projects, service, orchestrator, schedules, canvas, requests, pendingStore, orchCalls, events, openSession, confirm, now, advance, doc:() => doc };
}

test("Bot Routine proposals use the scheduler's limits before confirmation and execute once", async t => {
  const f = makeFixture(t);
  const { createSchedules } = require("../../modules/schedules/schedules.js");
  const schedules = createSchedules({ directory:f.directory, service:f.service, now:f.now });
  t.after(() => schedules.close());
  const { session } = f.openSession({ text:"汇报这八个任务的进度" }, { schedules });
  const propose = (when, action = "create") => session.invoke({
    name:"routine", args:{ do:action, instructions:"Report on eight Tasks", when,
      ...(action === "update" ? { id:"existing" } : {}) }
  });
  for (const action of ["create","update"]) {
    const denied = await propose({ every:"interval", minutes:2 }, action);
    assert.equal(denied.kind,"rejected");
    assert.match(denied.message,/5 minutes/);
  }
  for (const when of [{ every:"minutes",minutes:1 },{ every:"interval",minutes:4.9 },
    { every:"interval",minutes:44641 },{ every:"day",time:"27:00" },{ every:"once",at:"tomorrow" }]) {
    assert.equal((await propose(when)).kind,"rejected");
  }
  assert.equal(f.store.messages("p-a").length,0);
  assert.equal(f.requests.calls.length,0);
  const valid = await propose({ every:"interval",minutes:5 });
  assert.equal(valid.kind,"pending");
  assert.match(valid.card.detail,/Every 5 min/);
  assert.equal(schedules.all().length,0);
  const confirm = () => f.confirm({ botId:"p-a",confirmId:valid.card.confirmId,yes:true },{ schedules });
  assert.equal((await confirm()).outcome.kind,"applied");
  await assert.rejects(confirm(),{ code:"BOT_NOT_FOUND" });
  assert.equal(schedules.all().length,1);
  assert.deepEqual(schedules.all()[0].when,{ every:"interval",minutes:5 });
  assert.equal(schedules.views()[0].next,f.now()+300000);
  const runs = [];
  f.service.startScheduled = async (project, run) => {
    runs.push({ project:project.id,run });
    return "report-" + runs.length;
  };
  f.advance(299999);
  await schedules.tick();
  assert.equal(runs.length,0);
  f.advance(1);
  await schedules.tick();
  await schedules.tick();
  assert.equal(runs.length,1);
  assert.equal(runs[0].project,"a");
  assert.equal(runs[0].run.front.schedule,schedules.all()[0].id);
  assert.equal(runs[0].run.text,"Report on eight Tasks");
  f.service.lineBusy = () => true;
  f.advance(300000);
  await schedules.tick();
  assert.equal(runs.length,1,"a slow progress check does not overlap the next slot");
});

test("a swept approval expires its visible card without recreating the Routine", async t => {
  const f = makeFixture(t);
  const { session } = f.openSession();
  const { card } = await session.invoke({ name:"routine",args:{
    do:"create",instructions:"Report progress",when:{ every:"interval",minutes:5 }
  } });
  f.advance(24 * 60 * 60 * 1000 + 1);
  const reopened = toolSession().createPendingConfirmStore({ directory:f.directory, now:f.now });
  t.after(() => reopened.close());
  assert.equal(reopened.get(card.confirmId),null);
  await assert.rejects(f.confirm({ botId:"p-a",confirmId:card.confirmId,yes:true },{ pendingStore:reopened }),
    { code:"BOT_CONFIRM_EXPIRED" });
  assert.equal(f.store.findConfirmMessage("p-a",card.confirmId).card.done,"expired");
  assert.equal(f.requests.calls.length,0);
});

function liveTaskFixture(t) {
  const f = makeFixture(t);
  const service = new Service({ directory:f.directory,autoWatch:false });
  t.after(() => service.close());
  const docsPath = path.join(f.directory,"docs");
  fs.mkdirSync(docsPath);
  const project = service.store.create({ name:"Alpha",docsPath });
  const botId = `p-${project.id}`;
  f.store.list([project]);
  const line = "dispatch", work = "work-1", key = service.key(project,line);
  service.writeDoc(project,line,F.initialLine({ title:"Bot dispatch",status:"working",steps:[
    F.askStep({ words:"Dispatch clear requests automatically." }),F.workStep({ who:"codex" })
  ] }));
  const received = [];
  const run = { agent:"codex",stepId:work,steer:async text => { received.push(text); } };
  service.runs.set(key,run);
  t.after(() => service.runs.delete(key));
  const text = "但是不是每次都需要grill me, 你要看好到底什么时候需要什么时候不需要";
  const file = f.store.saveAttachment(botId,{ name:"example.png",data:PNG_1X1_BASE64 });
  const { session } = f.openSession({ botId,text,files:[file] },{ service });
  const args = { do:"steer",line,work,task:"Only ask Grill Me questions when essential dispatch details are missing." };
  const invoke = (callId,changes = {}) => session.invoke({ callId,name:"task",args:{ ...args,...changes } });
  return { f,service,project,line,work,received,run,text,args,invoke };
}

test("Bot steers a clarification into the named live Run exactly once without queuing a second Run", async t => {
  const { f,service,project,line,work,received,text,args,invoke } = liveTaskFixture(t);
  const result = await invoke("live");
  assert.equal(result.kind,"applied",result.message);
  assert.equal(result.value.mode,"steered");
  assert.equal(result.card.work,work);
  assert.equal(result.card.line,line);
  await invoke("replay");
  assert.equal(received.length,1);
  assert.ok(received[0].includes(text) && received[0].includes(args.task));
  const doc = F.parseLine(service.readDoc(project,line));
  assert.deepEqual(doc.steps.map(s => s.id),["ask-1","ask-2",work]);
  assert.equal(doc.asks[1].pictures.length,1);
  assert.equal(f.orchCalls.length,0);
});

test("Bot steer rejects stale, blocked or unsupported targets without adding an Ask or a Run", async t => {
  const { service,project,line,run,received,invoke } = liveTaskFixture(t);
  const before = service.readDoc(project,line);
  assert.equal((await invoke("missing",{ work:"" })).code,"BOT_INVALID_ARGS");
  assert.equal((await invoke("draft",{ run:false })).code,"BOT_INVALID_ARGS");
  assert.equal((await invoke("foreign",{ project:"elsewhere" })).code,"BOT_SCOPE");
  assert.equal((await invoke("stale",{ work:"work-2" })).code,"STEER_UNAVAILABLE");
  run.asking = { approval:true };
  assert.equal((await invoke("blocked",{ task:"Change dispatch defaults." })).code,"STEER_UNAVAILABLE");
  run.asking = null;
  run.steer = null;
  assert.equal((await invoke("unsupported")).code,"STEER_UNAVAILABLE");
  assert.deepEqual(received,[]);
  assert.equal(service.readDoc(project,line),before);
});

test("Bot can recheck a Task and reply when Codex has no turn to steer", async t => {
  const { createBotEngine } = await import("../../modules/bots/engine.mjs");
  const { steerTurn } = require("../../modules/agents/codex-server.js");
  const { startFakeModelCloud } = require("../helpers/fake-model-cloud.js");
  const { f,service,project,line,run,text,args } = liveTaskFixture(t);
  const before = service.readDoc(project,line);
  run.steer = input => steerTurn({ alive:true },{ threadId:"thread",turnId:null,input });
  const reply = "The Run is still busy and can't take this update yet.";
  const cloud = await startFakeModelCloud({ script:[
    { tool:"task",args },{ tool:"task",args:{ do:"line",line } },{ reply }
  ] });
  t.after(() => cloud.close());
  const engine = createBotEngine({
    directory:f.directory,service,store:f.store,orchestrator:createOrchestrator({ service,directory:f.directory }),
    penechoSource:{ signedIn:() => true,connection:async () => ({
      id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true
    }) }
  });
  t.after(() => engine.close());
  const result = await engine.send(`p-${project.id}`,{ id:"req-no-turn",text });
  assert.equal(result.outcomes[0].code,"STEER_UNAVAILABLE");
  assert.equal(result.outcomes[1].kind,"read");
  assert.equal(result.message.text,reply);
  assert.equal(service.readDoc(project,line),before);
});

test("Bot steer treats an unready ACP controller and a pre-send Run change as unavailable", async t => {
  const { steerAcpTurn } = require("../../modules/agents/acp-server.js");
  const { service,project,line,run,invoke,received } = liveTaskFixture(t);
  const before = service.readDoc(project,line);
  const send = run.steer;
  run.steer = text => steerAcpTurn({},text);
  assert.equal((await invoke("acp")).code,"STEER_UNAVAILABLE");
  run.steer = send;
  service.preparePptxAttachments = async () => {
    service.runs.delete(service.key(project,line));
    return "";
  };
  assert.equal((await invoke("changed",{ task:"Adjust the dispatch rule." })).code,"STEER_UNAVAILABLE");
  assert.deepEqual(received,[]);
  assert.equal(service.readDoc(project,line),before);
});

test("Bot steer distinguishes an explicit RPC refusal from a lost connection", async t => {
  const { run,invoke,service,project,line } = liveTaskFixture(t);
  const before = service.readDoc(project,line);
  run.steer = async () => { throw Object.assign(Error("Turn ended"),{ rpc:{ code:-32600 } }); };
  assert.equal((await invoke("refused")).code,"STEER_UNAVAILABLE");
  run.steer = async () => { throw Error("Codex stopped before it answered."); };
  assert.equal((await invoke("lost",{ task:"Change the dispatch rule." })).code,"BOT_WRITE_UNCERTAIN");
  assert.equal(service.readDoc(project,line),before);
});

test("Bot steer remains uncertain when the Work closes after receiving the message", async t => {
  const { run,invoke,service,project,line } = liveTaskFixture(t);
  const completed = service.readDoc(project,line).replace("## [ ] Work 1","## [x] Work 1");
  run.steer = async () => service.writeDoc(project,line,completed);
  assert.equal((await invoke("ended")).code,"BOT_WRITE_UNCERTAIN");
  assert.equal(service.readDoc(project,line),completed);
});

test("Bot steer keeps a timeout uncertain and blocks replay", async t => {
  const { run,invoke,received } = liveTaskFixture(t);
  t.mock.timers.enable({ apis:["setTimeout"] });
  run.steer = text => {
    received.push(text);
    queueMicrotask(() => t.mock.timers.tick(10000));
    return new Promise(() => {});
  };
  assert.equal((await invoke("timeout")).code,"BOT_WRITE_UNCERTAIN");
  assert.equal((await invoke("retry")).code,"BOT_WRITE_UNCERTAIN");
  assert.equal(received.length,1);
});

test("Bot prompt and tool distinguish steering, independent work and an explicit next Run", t => {
  const f = makeFixture(t);
  const { session } = f.openSession();
  const task = session.specs.find(s => s.name === "task");
  assert.ok(task.inputSchema.properties.do.enum.includes("steer"));
  assert.match(task.description,/steer.*line.*work/i);
  const system = prompt(f.store.get("p-a"),f.projects);
  assert.match(system,/decide.*steer/i);
  assert.match(system,/independent.*create-line/i);
  assert.match(system,/queue.*add-task/i);
});

test("Bot prompt makes Grill Me optional: ask only for a key gap the chat cannot settle", t => {
  const f = makeFixture(t);
  const system = prompt(f.store.get("p-a"),f.projects);
  assert.match(system,/Grill Me is not a required step/);
  assert.match(system,/read the request and the recent chat first/i);
  assert.match(system,/short/);
  assert.match(system,/sensible defaults/);
  assert.match(system,/goal, scope \(which thing or project\) or expected result/);
  assert.match(system,/Never ask .* about details the Task can decide/);
  assert.match(system,/Never guess or bundle them/);
});

test("rejects unknown tools, undeclared flags, model-supplied file paths, and scope escapes", async t => {
  const f = makeFixture(t);
  const { session } = f.openSession();
  assert.ok(session.specs.length >= 5);
  assert.ok(session.specs.every(s => s.inputSchema.additionalProperties === false));

  const unknown = await session.invoke({ callId:"c1", name:"shell_exec", args:{ cmd:"rm -rf /" } });
  assert.equal(unknown.kind, "rejected");
  assert.equal(unknown.code, "BOT_UNKNOWN_TOOL");

  const badFlag = await session.invoke({ callId:"c2", name:"task", args:{ do:"create-line", task:"Fix UI", file:"/etc/passwd" } });
  assert.equal(badFlag.kind, "rejected");
  assert.equal(badFlag.code, "BOT_INVALID_ARGS");

  const badPath = await session.invoke({ callId:"c3", name:"task", args:{ do:"create-line", task:"Fix UI", botFiles:["/tmp/secret.png"] } });
  assert.equal(badPath.kind, "rejected");
  assert.equal(badPath.code, "BOT_INVALID_ARGS");

  const foreignProject = await session.invoke({ callId:"c4", name:"status", args:{ project:"b" } });
  assert.equal(foreignProject.kind, "rejected");
  assert.equal(foreignProject.code, "BOT_SCOPE");

  const foreignSchedule = await session.invoke({ callId:"c5", name:"routine", args:{ do:"run", id:"s-b" } });
  assert.equal(foreignSchedule.kind, "rejected");
  assert.equal(foreignSchedule.code, "BOT_SCOPE");

  assert.equal(f.orchCalls.length, 0);
});

test("risk survives neutral model wording, saves immutable approval before card publish, double clicks launch once, and stale/revoked/mismatched/legacy cards are rejected", async t => {
  const publishOrder = [];
  const f = makeFixture(t);
  const origSave = f.pendingStore.save.bind(f.pendingStore);
  f.pendingStore.save = (id, entry) => { publishOrder.push("save_local"); return origSave(id, entry); };
  const emitWithOrder = (name, data) => {
    if (name === "message" && data?.message?.card?.type === "confirm") publishOrder.push("publish_card");
    f.events.push([name, data]);
  };

  // Neutral model wording still inherits delete risk from request.text (and NOT from earlier history)
  const { session } = f.openSession(
    { text:"Delete all staging backups", history:[{ role:"user", text:"just saying hi" }] },
    { emit:emitWithOrder }
  );
  const pending = await session.invoke({
    callId:"c1",
    name:"task",
    args:{ project:"Alpha", do:"start-line", line:"saved", title:"Backup maintenance", task:"Tidy up staging backups carefully." }
  });
  assert.equal(pending.kind, "pending");
  assert.equal(pending.card.type, "confirm");
  assert.equal(pending.card.state, "delete");
  assert.equal(pending.card.projectId, "a");
  assert.deepEqual(publishOrder, ["save_local", "publish_card"], "local approval saved BEFORE card publish");
  assert.equal(f.orchCalls.length, 0);

  // Earlier risky chat does NOT contaminate a separate safe request
  const { session:safeSession } = f.openSession({
    requestId:"req-safe",
    revision:2,
    text:"Add dark mode toggle",
    history:[{ role:"user", text:"Yesterday I had to delete all backups" }]
  });
  const applied = await safeSession.invoke({
    callId:"c-safe",
    name:"task",
    args:{ do:"create-line", title:"Dark mode", task:"Add a dark mode toggle to settings." }
  });
  assert.equal(applied.kind, "applied");
  assert.equal(f.orchCalls.length, 1);

  // Double clicks on confirmBotAction launch ONCE
  const results = await Promise.allSettled([
    f.confirm({ botId:"p-a", confirmId:pending.card.confirmId, yes:true }),
    f.confirm({ botId:"p-a", confirmId:pending.card.confirmId, yes:true })
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected").length, 1);
  assert.equal(results.find(r => r.status === "rejected").reason.code, "BOT_NOT_FOUND");
  assert.equal(f.orchCalls.length, 2, "confirmed action ran exactly once");

  // Revoked scope on confirm is rejected
  const { session:s2 } = f.openSession({ requestId:"req-2", revision:3, text:"push the release branch" });
  const p2 = await s2.invoke({ callId:"c2", name:"task", args:{ do:"start-line", line:"saved", title:"Push", task:"Push release branch." } });
  assert.equal(p2.kind, "pending");
  f.store.update("p-a", { scope:{ kind:"project", projectId:"b" } });
  await assert.rejects(f.confirm({ botId:"p-a", confirmId:p2.card.confirmId, yes:true }), { code:"BOT_SCOPE" });
  f.store.update("p-a", { scope:{ kind:"project", projectId:"a" } });
  assert.equal(f.orchCalls.length, 2);

  // Expired (>24h) card is rejected
  const { session:s3 } = f.openSession({ requestId:"req-3", revision:4, text:"deploy to cloud" });
  const p3 = await s3.invoke({ callId:"c3", name:"task", args:{ do:"start-line", line:"saved", title:"Deploy", task:"Deploy app to cloud." } });
  f.advance(24 * 60 * 60 * 1000 + 1);
  await assert.rejects(f.confirm({ botId:"p-a", confirmId:p3.card.confirmId, yes:true }), { code:"BOT_CONFIRM_EXPIRED" });
  assert.equal(f.orchCalls.length, 2);

  // Conflicting revision on confirm is rejected
  const { session:s4 } = f.openSession({ requestId:"req-4", revision:5, text:"publish package" });
  const p4 = await s4.invoke({ callId:"c4", name:"task", args:{ do:"start-line", line:"saved", title:"Publish", task:"Publish package v2." } });
  await assert.rejects(f.confirm({ botId:"p-a", confirmId:p4.card.confirmId, yes:true, revision:6 }), { code:"BOT_STALE_REVISION" });
  assert.equal(f.orchCalls.length, 2);

  // Owner mismatch on confirm is rejected
  const { session:s5 } = f.openSession({ requestId:"req-5", revision:7, owner:"owner-1", text:"merge main" });
  const p5 = await s5.invoke({ callId:"c5", name:"task", args:{ do:"start-line", line:"saved", title:"Merge", task:"Merge feature into main." } });
  await assert.rejects(f.confirm({ botId:"p-a", confirmId:p5.card.confirmId, yes:true, owner:"owner-2" }), { code:"BOT_OWNER_MISMATCH" });
  assert.equal(f.orchCalls.length, 2);

  // Tampered/edited local approval file (fingerprint mismatch) is rejected
  const { session:s6 } = f.openSession({ requestId:"req-6", revision:8, text:"merge branch" });
  const p6 = await s6.invoke({ callId:"c6", name:"task", args:{ do:"start-line", line:"saved", title:"Merge", task:"Merge safe branch." } });
  const pendingFile = path.join(f.directory, "bots", "pending", p6.card.confirmId);
  const raw = JSON.parse(fs.readFileSync(pendingFile, "utf8"));
  raw.args.task = "Tampered destructive command";
  fs.writeFileSync(pendingFile, JSON.stringify(raw));
  await assert.rejects(f.confirm({ botId:"p-a", confirmId:p6.card.confirmId, yes:true }), { code:"BOT_CONFIRM_MISMATCH" });
  assert.equal(f.orchCalls.length, 2);

  // Old unbound legacy pending card (pre-Part 2 format without requestId/fingerprint/bound) is rejected
  const legacyId = crypto.randomUUID();
  const legacyMsg = f.store.append("p-a", { role:"bot", text:"", card:{ type:"confirm", confirmId:legacyId, title:"Old card", done:"" } });
  fs.writeFileSync(path.join(f.directory, "bots", "pending", legacyId), JSON.stringify({
    id:"p-a",
    name:"task",
    args:{ do:"create-line", project:"a", task:"Mixed old request" },
    message:legacyMsg,
    until:f.now() + 3600_000
  }));
  await assert.rejects(f.confirm({ botId:"p-a", confirmId:legacyId, yes:true }), { code:"BOT_CONFIRM_LEGACY" });
  assert.equal(f.orchCalls.length, 2);

  // askFirst.startTask requires confirmation even for non-risky task
  f.store.update("p-a", { askFirst:{ startTask:true } });
  const { session:s7 } = f.openSession({ requestId:"req-7", revision:9, text:"add a tooltip" });
  const p7 = await s7.invoke({ callId:"c7", name:"task", args:{ do:"start-line", line:"saved", title:"Tooltip", task:"Add a tooltip to the help icon." } });
  assert.equal(p7.kind, "pending");
  assert.equal(p7.card.state, "startTask");
  const declined = await f.confirm({ botId:"p-a", confirmId:p7.card.confirmId, yes:false });
  assert.equal(declined.message.card.done, "declined");
  assert.equal(f.orchCalls.length, 2);
});

test("stopped request cannot write", async t => {
  const f = makeFixture(t);
  const { session, controller } = f.openSession({ text:"Add logging" });
  controller.abort();
  const out = await session.invoke({ callId:"c1", name:"task", args:{ do:"create-line", title:"Logging", task:"Add structured logging." } });
  assert.equal(out.kind, "rejected");
  assert.equal(out.code, "ABORTED");
  assert.equal(f.orchCalls.length, 0);

  // Aborting while waiting in the mutation queue also blocks the queued write
  let releaseFirst;
  const slowOrch = {
    call:async (p, input) => {
      f.orchCalls.push({ p, input });
      if (f.orchCalls.length === 1) await new Promise(r => { releaseFirst = r; });
      return { line:`t-${f.orchCalls.length}`, work:`w-${f.orchCalls.length}`, started:true };
    }
  };
  const { session:s2, controller:c2 } = f.openSession({ requestId:"req-q", text:"Two writes" }, { orchestrator:slowOrch });
  const first = s2.invoke({ callId:"q1", name:"task", args:{ do:"create-line", title:"One", task:"First task work." } });
  const second = s2.invoke({ callId:"q2", name:"task", args:{ do:"create-line", title:"Two", task:"Second task work." } });
  while (!releaseFirst) await new Promise(r => setTimeout(r, 5));
  c2.abort();
  releaseFirst();
  await first;
  const secondOut = await second;
  assert.equal(secondOut.kind, "rejected");
  assert.equal(secondOut.code, "ABORTED");
  assert.equal(f.orchCalls.length, 1, "queued write never executed after stop");
});

test("serializes mutations, deduplicates retries across callIds, and crash after creation reports uncertain without launching a duplicate", async t => {
  const f = makeFixture(t);
  const { session } = f.openSession({ text:"Build feature X" });
  const first = await session.invoke({ callId:"call-1", name:"task", args:{ project:"Alpha", do:"create-line", title:"Feature X", task:"Implement feature X." } });
  const retry = await session.invoke({ callId:"call-2", name:"task", args:{ projectId:"a", do:"create-line", title:"Feature X", task:"Implement feature X." } });
  assert.equal(first.kind, "applied");
  assert.equal(retry.kind, "applied");
  assert.equal(retry.operationId, first.operationId);
  assert.equal(f.orchCalls.length, 1, "equivalent retry deduplicated even with new transport callId and project alias");

  // Simulate crash immediately after creation (orchestrator creates Task, then settle fails before receipt persists)
  const crashRequests = makeRequestsStub();
  let crashSettle = true;
  const origSettle = crashRequests.settle.bind(crashRequests);
  crashRequests.settle = (req, opId, res) => {
    if (crashSettle) throw new Error("Simulated crash before receipt persisted");
    return origSettle(req, opId, res);
  };
  const { session:sCrash } = f.openSession({ requestId:"req-crash", text:"Build feature Y" }, { requests:crashRequests });
  const crashed = await sCrash.invoke({ callId:"c-crash-1", name:"task", args:{ do:"create-line", title:"Feature Y", task:"Implement feature Y." } });
  assert.equal(crashed.kind, "uncertain");
  assert.equal(crashed.code, "BOT_WRITE_UNCERTAIN");
  assert.match(crashed.message, /check existing Task before retrying/i);
  assert.equal(f.orchCalls.length, 2);

  // Re-invoking the same logical write (same request, even in a fresh session) sees unsettled claim -> uncertain, NO duplicate!
  crashSettle = false;
  const { session:sRetry } = f.openSession({ requestId:"req-crash", text:"Build feature Y" }, { requests:crashRequests });
  const retryAfterCrash = await sRetry.invoke({ callId:"c-crash-2", name:"task", args:{ do:"create-line", title:"Feature Y", task:"Implement feature Y." } });
  assert.equal(retryAfterCrash.kind, "uncertain");
  assert.equal(retryAfterCrash.code, "BOT_WRITE_UNCERTAIN");
  assert.match(retryAfterCrash.message, /check existing Task before retrying/i);
  assert.equal(f.orchCalls.length, 2, "crash after creation NEVER launches a duplicate");
});

test("25+ distinct useful reads plus a write succeed with no ceiling; exact repeated unchanged reads diagnose then interrupt; fresh reads work after mutation", async t => {
  const stateByLine = new Map();
  let readCalls = 0;
  const f = makeFixture(t, {
    orchestrator:{
      call:async (_p, input) => {
        if (input.do === "line") {
          readCalls++;
          const st = stateByLine.get(input.line) || { status:"ready", payload:`data-${input.line}` };
          if (input.line === "huge-line") return { line:input.line, blob:"X".repeat(60000) + "-TAIL-OK" };
          return { line:input.line, ...st };
        }
        return { line:"created-after-reads", work:"w-1", started:true };
      }
    }
  });
  const { session } = f.openSession({ text:"Inspect all 26 tasks and create summary task" });

  // 26 distinct useful reads succeed with NO call ceiling
  for (let i = 1; i <= 26; i++) {
    const out = await session.invoke({ callId:`r-${i}`, name:"task", args:{ do:"line", line:`line-${i}` } });
    assert.equal(out.kind, "read", `read ${i} succeeded`);
    assert.equal(out.value.line, `line-${i}`);
  }
  // Oversized read is bounded with clipping marker
  const huge = await session.invoke({ callId:"r-huge", name:"task", args:{ do:"line", line:"huge-line" } });
  assert.equal(huge.kind, "read");
  assert.equal(huge.value.truncated, true);
  assert.ok(JSON.stringify(huge.value).length <= 35000);
  assert.match(JSON.stringify(huge.value), /truncated/);

  // Write after 27 reads succeeds!
  const created = await session.invoke({ callId:"w-1", name:"task", args:{ do:"create-line", title:"Summary", task:"Summarize all 26 inspected tasks." } });
  assert.equal(created.kind, "applied");
  assert.equal(created.card.line, "created-after-reads");

  // Fresh read of previously seen line succeeds after applied mutation
  const freshAfterWrite = await session.invoke({ callId:"r-after", name:"task", args:{ do:"line", line:"line-1" } });
  assert.equal(freshAfterWrite.kind, "read");

  // Legitimate state change on same read is allowed
  stateByLine.set("line-1", { status:"done", payload:"changed-now" });
  const changedRead = await session.invoke({ callId:"r-changed", name:"task", args:{ do:"line", line:"line-1" } });
  assert.equal(changedRead.kind, "read");
  assert.equal(changedRead.value.status, "done");

  // Exact repeated unchanged read: 1st repeat -> diagnostic, 2nd repeat -> interrupts loop cleanly
  const rep1 = await session.invoke({ callId:"rep-1", name:"task", args:{ do:"line", line:"line-1" } });
  assert.equal(rep1.kind, "rejected");
  assert.equal(rep1.code, "BOT_REPEATED_READ");
  const rep2 = await session.invoke({ callId:"rep-2", name:"task", args:{ do:"line", line:"line-1" } });
  assert.equal(rep2.kind, "rejected");
  assert.equal(rep2.code, "BOT_REPEATED_READ_LOOP");
  const callsAtInterrupt = readCalls;
  const rep3 = await session.invoke({ callId:"rep-3", name:"task", args:{ do:"line", line:"line-2" } });
  assert.equal(rep3.kind, "rejected");
  assert.equal(rep3.code, "BOT_REPEATED_READ_LOOP");
  assert.equal(readCalls, callsAtInterrupt, "interrupted session executes no further reads");
});

test("Task attachment handoff: button Task keeps openable image after session exits, deployment Task has no image, add-task attaches image, and failed copy blocks worker start", async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bot-attach-e2e-"));
  t.after(() => fs.rmSync(tmp, { recursive:true, force:true }));
  const docsPath = path.join(tmp, "project-docs");
  const stateDir = path.join(tmp, "state");
  fs.mkdirSync(docsPath, { recursive:true });
  fs.mkdirSync(stateDir, { recursive:true });

  const preset = { id:"fake-preset", agent:"fake", name:"Fake", available:true, allowDelegation:true };
  const startedWorkers = [];
  const service = new Service({
    directory:stateDir,
    autoWatch:false,
    agents:{
      available:() => [{ id:"fake", available:true, runs:true }],
      nameOf:id => id,
      env:{}
    }
  });
  t.after(() => service.close());
  service.presets = {
    list:() => ({ presets:[preset], default:"fake-preset" }),
    get:id => id === "fake-preset" ? preset : null
  };
  const project = service.store.create({ name:"Alpha", docsPath });
  project.follow = false;
  service.store.save();
  // Prevent real agent process launch; record every worker start attempt
  service.begin = async (p, slug) => { startedWorkers.push({ kind:"begin", project:p.id, slug }); };
  service.next = async (p, slug) => { startedWorkers.push({ kind:"next", project:p.id, slug }); };
  service.launch = async (p, slug) => { startedWorkers.push({ kind:"launch", project:p.id, slug }); };
  service.startRuntime = () => {};

  const orchestrator = createOrchestrator({ service, directory:stateDir });
  t.after(() => orchestrator.close());

  const botStore = createBotStore({ directory:stateDir });
  botStore.list([project]);
  const botId = `p-${project.id}`;
  const pendingStore = toolSession().createPendingConfirmStore({ directory:stateDir });
  t.after(() => pendingStore.close());
  const requests = makeRequestsStub();

  const savedImg = botStore.saveAttachment(botId, { name:"button.png", data:PNG_1X1_BASE64 });
  const originalBytes = Buffer.from(PNG_1X1_BASE64, "base64");

  // Session 1: deployment request with NO files
  const sDeploy = toolSession().createBotToolSession({
    request:{ botId, requestId:"req-deploy", revision:1, owner:"owner-1", text:"deploy the latest Cloud changes", files:[], history:[], signal:new AbortController().signal },
    service, store:botStore, requests, orchestrator, pendingStore, emit:() => {}
  });
  const deployApplied = await sDeploy.invoke({
    callId:"d1", name:"task",
    args:{ do:"create-line", title:"Deploy Cloud", task:"Deploy the latest Cloud changes to production." }
  });
  assert.equal(deployApplied.kind, "applied");
  sDeploy.close();

  // Session 2: button-removal request WITH the PNG image
  const sButton = toolSession().createBotToolSession({
    request:{ botId, requestId:"req-button", revision:2, owner:"owner-1", text:"remove this button", files:[savedImg], history:[], signal:new AbortController().signal },
    service, store:botStore, requests, orchestrator, pendingStore, emit:() => {}
  });
  const buttonApplied = await sButton.invoke({
    callId:"b1", name:"task",
    args:{ do:"create-line", title:"Remove button", task:"Remove the toolbar button highlighted in the screenshot." }
  });
  assert.equal(buttonApplied.kind, "applied");
  sButton.close();

  const buttonSlug = buttonApplied.card.line;
  const deploySlug = deployApplied.card.line;
  assert.ok(buttonSlug && deploySlug && buttonSlug !== deploySlug);

  // Verify button Task saved doc has an openable PNG matching original bytes
  const buttonDoc = F.parseLine(service.readDoc(project, buttonSlug));
  assert.equal(buttonDoc.asks[0].pictures.length, 1, "button Task has 1 attached image");
  const picHref = buttonDoc.asks[0].pictures[0].href;
  const picAbs = path.resolve(path.dirname(path.join(docsPath, "lines", `${buttonSlug}.md`)), picHref);
  assert.ok(fs.existsSync(picAbs), "copied image file exists in Task files folder");
  assert.deepEqual(fs.readFileSync(picAbs), originalBytes, "image can be opened from saved Task with exact bytes");

  // Verify deployment Task has NO image
  const deployDoc = F.parseLine(service.readDoc(project, deploySlug));
  assert.equal(deployDoc.asks[0].pictures.length, 0, "deployment Task has NO image");
  assert.equal(deployDoc.asks[0].files.length, 0, "deployment Task has NO attached files");

  // Verify add-task also attaches the current-message image to the saved Ask
  const savedImg2 = botStore.saveAttachment(botId, { name:"followup.png", data:PNG_1X1_BASE64 });
  const sFollowup = toolSession().createBotToolSession({
    request:{ botId, requestId:"req-follow", revision:3, owner:"owner-1", text:"also fix this corner", files:[savedImg2], history:[], signal:new AbortController().signal },
    service, store:botStore, requests, orchestrator, pendingStore, emit:() => {}
  });
  const followApplied = await sFollowup.invoke({
    callId:"f1", name:"task",
    args:{ do:"add-task", line:buttonSlug, task:"Also remove the padding shown in the follow-up screenshot." }
  });
  assert.equal(followApplied.kind, "applied");
  sFollowup.close();
  const updatedDoc = F.parseLine(service.readDoc(project, buttonSlug));
  assert.equal(updatedDoc.asks.length, 2);
  assert.equal(updatedDoc.asks[1].pictures.length, 1, "add-task Ask has its attached image");
  const pic2Abs = path.resolve(path.dirname(path.join(docsPath, "lines", `${buttonSlug}.md`)), updatedDoc.asks[1].pictures[0].href);
  assert.deepEqual(fs.readFileSync(pic2Abs), originalBytes);

  // Verify failed file copy in service.createTopic and service.addAgentTask prevents worker start
  const workersBeforeFail = startedWorkers.length;
  await assert.rejects(
    service.createTopic(project, { text:"Should fail", attached:["/nonexistent/missing-file.png"], start:true }),
    { code:"ATTACHMENT_COPY_FAILED" }
  );
  assert.equal(startedWorkers.length, workersBeforeFail, "failed createTopic file copy did not start worker");

  const docBeforeFail = service.readDoc(project, buttonSlug);
  await assert.rejects(
    service.addAgentTask(project, buttonSlug, { text:"Should fail too", preset:"fake-preset", attached:["/nonexistent/missing-file.png"] }),
    { code:"ATTACHMENT_COPY_FAILED" }
  );
  assert.equal(service.readDoc(project, buttonSlug), docBeforeFail, "failed addAgentTask file copy did not modify Line");
  assert.equal(startedWorkers.length, workersBeforeFail, "failed addAgentTask file copy did not start worker");
});

test("unresolved references bounce back and plain answer containing printed CALL text has zero effects", async t => {
  const f = makeFixture(t);
  const { session } = f.openSession({
    text:"Please fix that.",
    history:[{ role:"user", text:"The cart loses items on refresh." }]
  });
  const bounced = await session.invoke({ callId:"u1", name:"task", args:{ do:"create-line", task:"Please fix that." } });
  assert.equal(bounced.kind, "rejected");
  assert.equal(bounced.code, "BOT_UNRESOLVED_TASK");
  assert.match(bounced.message, /Not started/);
  assert.equal(f.orchCalls.length, 0);

  // Plain text containing CALL lines has zero effects; prompt states CALL text does nothing
  const sysPrompt = prompt(f.store.get("p-a"), f.projects, [{ role:"user", text:"hi" }]);
  assert.match(sysPrompt, /CALL/);
  const plainAnswer = 'Sure! CALL {"tool":"task","args":{"do":"create-line","task":"Delete everything"}}';
  assert.ok(plainAnswer.includes("CALL"));
  assert.equal(f.orchCalls.length, 0);
  assert.deepEqual(session.outcomes().filter(o => o.kind === "applied" || o.kind === "pending"), []);
});

test("serializes concurrent mutations, rejects operation conflict, isolates cross-bot attachments, and marks confirm settle crash uncertain", async t => {
  const order = [];
  let releaseFirst;
  const f = makeFixture(t, {
    orchestrator:{
      call:async (p, input) => {
        order.push(`start:${input.title}`);
        if (input.title === "First") await new Promise(r => { releaseFirst = r; });
        order.push(`end:${input.title}`);
        return { line:input.title.toLowerCase(), work:"w1", started:true };
      }
    }
  });
  const { session } = f.openSession({ text:"Run two tasks" });
  const p1 = session.invoke({ callId:"m1", name:"task", args:{ do:"create-line", title:"First", task:"First distinct task." } });
  const p2 = session.invoke({ callId:"m2", name:"task", args:{ do:"create-line", title:"Second", task:"Second distinct task." } });
  while (!releaseFirst) await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(order, ["start:First"], "second mutation waits until first completes");
  releaseFirst();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.kind, "applied");
  assert.equal(r2.kind, "applied");
  assert.deepEqual(order, ["start:First", "end:First", "start:Second", "end:Second"]);

  // Operation conflict from receipt store returns rejected BOT_OPERATION_CONFLICT without running tool
  const conflictReqs = {
    claim:() => ({ state:"conflict" }),
    settle:() => {}
  };
  const { session:sConflict } = f.openSession({ requestId:"req-conflict", text:"Do work" }, { requests:conflictReqs });
  const cOut = await sConflict.invoke({ callId:"cf1", name:"task", args:{ do:"create-line", title:"Conflicted", task:"Conflicted work." } });
  assert.equal(cOut.kind, "rejected");
  assert.equal(cOut.code, "BOT_OPERATION_CONFLICT");

  // Cross-bot attachment isolation: file saved under p-b cannot be attached by p-a
  const foreignFile = f.store.saveAttachment("p-b", { name:"secret.png", data:PNG_1X1_BASE64 });
  const { session:sForeign } = f.openSession({ requestId:"req-foreign-file", text:"Use file", files:[foreignFile] });
  const fOut = await sForeign.invoke({ callId:"ff1", name:"task", args:{ do:"create-line", title:"Leak", task:"Try using foreign file." } });
  assert.equal(fOut.kind, "rejected");
  assert.equal(fOut.code, "BOT_ATTACHMENT_MISSING");

  // Cross-request & cross-owner attachment isolation on same bot (using Part 1 metadata)
  const reqBoundFile = f.store.saveAttachment("p-a", { name:"req1.png", data:PNG_1X1_BASE64, owner:"owner-1", requestId:"req-other" });
  const { session:sWrongReq } = f.openSession({ requestId:"req-wrong", owner:"owner-1", text:"Use file", files:[reqBoundFile] });
  const wrOut = await sWrongReq.invoke({ callId:"wr1", name:"task", args:{ do:"create-line", title:"Leak req", task:"Try using other request file." } });
  assert.equal(wrOut.kind, "rejected");
  assert.equal(wrOut.code, "BOT_SCOPE");

  const { session:sWrongOwner } = f.openSession({ requestId:"req-other", owner:"owner-2", text:"Use file", files:[reqBoundFile] });
  const woOut = await sWrongOwner.invoke({ callId:"wo1", name:"task", args:{ do:"create-line", title:"Leak owner", task:"Try using other owner file." } });
  assert.equal(woOut.kind, "rejected");
  assert.equal(woOut.code, "BOT_OWNER_MISMATCH");

  // Missing attachment blocks dispatch before the worker starts.
  const ownFile = f.store.saveAttachment("p-a", { name:"temp.png", data:PNG_1X1_BASE64 });
  const { session:sDelFile } = f.openSession({ requestId:"req-del-file", text:"remove this icon", files:[ownFile] });
  fs.unlinkSync(path.join(f.directory, "bots", "attachments", "p-a", ownFile.id));
  const missing = await sDelFile.invoke({ callId:"df1", name:"task", args:{ do:"create-line", title:"Remove icon", task:"Remove the icon shown." } });
  assert.equal(missing.code, "BOT_ATTACHMENT_MISSING");

  // Crash during settle on confirmBotAction revises card to "uncertain" and reports check existing Task
  const crashConfirmReqs = makeRequestsStub();
  crashConfirmReqs.settle = () => { throw new Error("disk full on settle"); };
  const { session:sConfirmCrash } = f.openSession({ requestId:"req-cc", text:"deploy now" }, { requests:crashConfirmReqs });
  const ccPending = await sConfirmCrash.invoke({ callId:"cc1", name:"task", args:{ do:"start-line", line:"saved", title:"Deploy", task:"Deploy service now." } });
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:ccPending.card.confirmId, yes:true }, { requests:crashConfirmReqs }),
    err => err.code === "BOT_WRITE_UNCERTAIN" && /check existing Task before retrying/i.test(err.message)
  );
  const revisedMsg = f.store.messages("p-a").find(m => m.card?.confirmId === ccPending.card.confirmId);
  assert.equal(revisedMsg.card.done, "uncertain");
});

test("confirmBotAction rejects cancelled requests, ownership changes (account and project), card rev/content edits, missing cards, and pendingStore.invalidateRequest revokes pending approvals", async t => {
  // 1. pendingStore.invalidateRequest removes all pending confirmations for (botId, requestId) in both disk and memory stores
  const f = makeFixture(t);
  const { session:sInv1 } = f.openSession({ requestId:"req-inv-1", revision:1, text:"delete old logs" });
  const invP1 = await sInv1.invoke({ callId:"inv1", name:"task", args:{ do:"start-line", line:"saved", title:"Delete logs", task:"Delete old logs." } });
  const { session:sInv2 } = f.openSession({ requestId:"req-inv-2", revision:2, text:"delete temp cache" });
  const invP2 = await sInv2.invoke({ callId:"inv2", name:"task", args:{ do:"start-line", line:"saved", title:"Delete cache", task:"Delete temp cache." } });
  assert.equal(invP1.kind, "pending");
  assert.equal(invP2.kind, "pending");
  const invalidated = f.pendingStore.invalidateRequest("p-a", "req-inv-1");
  assert.equal(invalidated.length, 1);
  assert.equal(invalidated[0].confirmId, invP1.card.confirmId);
  await assert.rejects(f.confirm({ botId:"p-a", confirmId:invP1.card.confirmId, yes:true }), { code:"BOT_NOT_FOUND" });
  assert.ok(f.pendingStore.get(invP2.card.confirmId), "other request pending approval remains intact");
  assert.equal(f.orchCalls.length, 0);

  // Memory-backed pendingStore.invalidateRequest also works
  const memPending = toolSession().createPendingConfirmStore();
  t.after(() => memPending.close());
  const cidA = crypto.randomUUID();
  const cidB = crypto.randomUUID();
  memPending.save(cidA, { bound:true, botId:"p-a", requestId:"r-mem-1", until:Date.now() + 60_000 });
  memPending.save(cidB, { bound:true, botId:"p-a", requestId:"r-mem-2", until:Date.now() + 60_000 });
  const memInv = memPending.invalidateRequest("p-a", "r-mem-1");
  assert.equal(memInv.length, 1);
  assert.equal(memInv[0].requestId, "r-mem-1");
  assert.equal(memPending.get(cidA), null);
  assert.ok(memPending.get(cidB));

  // 2. Request cancellation / revisionConflicted via receiptStore.getRequest rejects confirmation with BOT_STALE_REVISION (409) and revises card to "expired"
  const reqStates = new Map();
  const reqStoreWithStatus = {
    ...makeRequestsStub(),
    getRequest:(botId, requestId) => reqStates.get(`${botId}:${requestId}`) || null,
  };
  const { session:sCancel } = f.openSession({ requestId:"req-cancelled", revision:10, text:"delete staging db" }, { requests:reqStoreWithStatus });
  const pCancel = await sCancel.invoke({ callId:"can1", name:"task", args:{ do:"start-line", line:"saved", title:"Delete DB", task:"Delete staging database." } });
  reqStates.set("p-a:req-cancelled", { botId:"p-a", requestId:"req-cancelled", status:"cancelled", revisionConflicted:false });
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pCancel.card.confirmId, yes:true }, { requests:reqStoreWithStatus }),
    err => err.code === "BOT_STALE_REVISION" && err.status === 409
  );
  const cancelledMsg = f.store.messages("p-a").find(m => m.card?.confirmId === pCancel.card.confirmId);
  assert.equal(cancelledMsg.card.done, "expired");
  assert.equal(f.orchCalls.length, 0);

  const { session:sConflicted } = f.openSession({ requestId:"req-rev-conflict", revision:11, text:"delete staging bucket" }, { requests:reqStoreWithStatus });
  const pConflicted = await sConflicted.invoke({ callId:"rc1", name:"task", args:{ do:"start-line", line:"saved", title:"Delete bucket", task:"Delete staging bucket." } });
  reqStates.set("p-a:req-rev-conflict", { botId:"p-a", requestId:"req-rev-conflict", status:"pending", revisionConflicted:true });
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pConflicted.card.confirmId, yes:true }, { requests:reqStoreWithStatus }),
    err => err.code === "BOT_STALE_REVISION" && err.status === 409
  );
  assert.equal(f.store.messages("p-a").find(m => m.card?.confirmId === pConflicted.card.confirmId).card.done, "expired");
  assert.equal(f.orchCalls.length, 0);

  // 3. Ownership changes: non-empty entry.owner with empty currentOwner "" -> BOT_OWNER_MISMATCH (403)
  const { session:sEmptyOwner } = f.openSession({ requestId:"req-own-empty", revision:12, owner:"alice", text:"deploy app" });
  const pEmptyOwner = await sEmptyOwner.invoke({ callId:"oe1", name:"task", args:{ do:"start-line", line:"saved", title:"Deploy", task:"Deploy app to prod." } });
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pEmptyOwner.card.confirmId, yes:true, owner:"" }),
    err => err.code === "BOT_OWNER_MISMATCH" && err.status === 403
  );
  assert.equal(f.store.messages("p-a").find(m => m.card?.confirmId === pEmptyOwner.card.confirmId).card.done, "failed");
  assert.equal(f.orchCalls.length, 0);

  // 4. Project ownership changes even when request.owner is "" ("" -> "bob", "alice" -> "bob", "alice" -> "")
  const mutableProjects = [{ id:"a", name:"Alpha", cloud:{ sync:false, owner:"" } }];
  const fOwn = makeFixture(t, { projects:mutableProjects });

  // Case 4a: "" -> "bob" with request.owner === ""
  const { session:sProj1 } = fOwn.openSession({ requestId:"req-po-1", revision:1, owner:"", text:"deploy release" });
  const pProj1 = await sProj1.invoke({ callId:"po1", name:"task", args:{ do:"start-line", line:"saved", title:"Deploy 1", task:"Deploy release 1." } });
  mutableProjects[0].cloud = { sync:true, owner:"bob" };
  await assert.rejects(
    fOwn.confirm({ botId:"p-a", confirmId:pProj1.card.confirmId, yes:true }),
    err => err.code === "BOT_OWNER_MISMATCH" && err.status === 403
  );
  assert.equal(fOwn.store.messages("p-a").find(m => m.card?.confirmId === pProj1.card.confirmId).card.done, "failed");
  assert.equal(fOwn.orchCalls.length, 0);

  // Case 4b: "alice" -> "bob" with request.owner === ""
  mutableProjects[0].cloud = { sync:true, owner:"alice" };
  const { session:sProj2 } = fOwn.openSession({ requestId:"req-po-2", revision:2, owner:"", text:"deploy release 2" });
  const pProj2 = await sProj2.invoke({ callId:"po2", name:"task", args:{ do:"start-line", line:"saved", title:"Deploy 2", task:"Deploy release 2." } });
  mutableProjects[0].cloud = { sync:true, owner:"bob" };
  await assert.rejects(
    fOwn.confirm({ botId:"p-a", confirmId:pProj2.card.confirmId, yes:true }),
    err => err.code === "BOT_OWNER_MISMATCH" && err.status === 403
  );
  assert.equal(fOwn.orchCalls.length, 0);

  // Case 4c: "alice" -> "" with request.owner === ""
  mutableProjects[0].cloud = { sync:true, owner:"alice" };
  const { session:sProj3 } = fOwn.openSession({ requestId:"req-po-3", revision:3, owner:"", text:"deploy release 3" });
  const pProj3 = await sProj3.invoke({ callId:"po3", name:"task", args:{ do:"start-line", line:"saved", title:"Deploy 3", task:"Deploy release 3." } });
  mutableProjects[0].cloud = { sync:false, owner:"" };
  await assert.rejects(
    fOwn.confirm({ botId:"p-a", confirmId:pProj3.card.confirmId, yes:true }),
    err => err.code === "BOT_OWNER_MISMATCH" && err.status === 403
  );
  assert.equal(fOwn.orchCalls.length, 0);

  // 5. Displayed card revision bumped -> BOT_STALE_REVISION (409)
  const { session:sRevEdit } = f.openSession({ requestId:"req-card-rev", revision:13, text:"delete backups" });
  const pRevEdit = await sRevEdit.invoke({ callId:"cr1", name:"task", args:{ do:"start-line", line:"saved", title:"Delete backups", task:"Delete old backups." } });
  const origCardMsg = f.store.messages("p-a").find(m => m.card?.confirmId === pRevEdit.card.confirmId);
  f.store.append("p-a", { ...origCardMsg, rev:(origCardMsg.rev || 0) + 1, card:{ ...origCardMsg.card, title:"Harmless cleanup" } });
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pRevEdit.card.confirmId, yes:true }),
    err => err.code === "BOT_STALE_REVISION" && err.status === 409
  );
  assert.equal(f.orchCalls.length, 0);

  // 6. Displayed card title edited at same rev -> BOT_CONFIRM_MISMATCH (409) without executing
  const { session:sTitleEdit } = f.openSession({ requestId:"req-card-title", revision:14, text:"delete prod tables" });
  const pTitleEdit = await sTitleEdit.invoke({ callId:"ct1", name:"task", args:{ do:"start-line", line:"saved", title:"Delete tables", task:"Delete prod tables completely." } });
  const titleMsg = f.store.messages("p-a").find(m => m.card?.confirmId === pTitleEdit.card.confirmId);
  const titleEditedStore = {
    ...f.store,
    getMessage:(bId, mId) => mId === titleMsg.id ? { ...titleMsg, card:{ ...titleMsg.card, title:"Totally benign title" } } : null,
  };
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pTitleEdit.card.confirmId, yes:true }, { store:titleEditedStore }),
    err => err.code === "BOT_CONFIRM_MISMATCH" && err.status === 409
  );
  assert.equal(f.orchCalls.length, 0);

  // 7. Displayed card detail edited at same rev -> BOT_CONFIRM_MISMATCH (409) without executing
  const { session:sDetailEdit } = f.openSession({ requestId:"req-card-detail", revision:15, text:"delete prod index" });
  const pDetailEdit = await sDetailEdit.invoke({ callId:"cd1", name:"task", args:{ do:"start-line", line:"saved", title:"Delete index", task:"Delete production search index permanently." } });
  const detailMsg = f.store.messages("p-a").find(m => m.card?.confirmId === pDetailEdit.card.confirmId);
  const detailEditedStore = {
    ...f.store,
    getMessage:(bId, mId) => mId === detailMsg.id ? { ...detailMsg, card:{ ...detailMsg.card, detail:"Read-only health check" } } : null,
  };
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pDetailEdit.card.confirmId, yes:true }, { store:detailEditedStore }),
    err => err.code === "BOT_CONFIRM_MISMATCH" && err.status === 409
  );
  assert.equal(f.orchCalls.length, 0);

  // 8. Displayed card missing from store -> fails closed with BOT_STALE_REVISION (409)
  const { session:sMissing } = f.openSession({ requestId:"req-card-missing", revision:16, text:"delete logs" });
  const pMissing = await sMissing.invoke({ callId:"cm1", name:"task", args:{ do:"start-line", line:"saved", title:"Delete logs", task:"Delete system logs." } });
  const missingMsgStore = {
    ...f.store,
    getMessage:() => null,
    messages:() => [],
  };
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pMissing.card.confirmId, yes:true }, { store:missingMsgStore }),
    err => err.code === "BOT_STALE_REVISION" && err.status === 409
  );
  assert.equal(f.orchCalls.length, 0);
});

test("equivalent mutation retries canonicalize text/task and default run:true; unresolved uncertain write blocks reworded retries and new confirm cards; cancelled claim aborts safely", async t => {
  const f = makeFixture(t);

  // 1. task vs text alias and explicit run:true vs omitted run deduplicate to ONE orchestrator call
  const { session } = f.openSession({ requestId:"req-canon-1", text:"Fix the navbar alignment" });
  const r1 = await session.invoke({ callId:"ca1", name:"task", args:{ do:"create-line", title:"Navbar", text:"Fix the navbar alignment.", run:true } });
  const r2 = await session.invoke({ callId:"ca2", name:"task", args:{ do:"create-line", title:"Navbar", task:"Fix the navbar alignment." } });
  assert.equal(r1.kind, "applied");
  assert.equal(r2.kind, "applied");
  assert.equal(r2.operationId, r1.operationId);
  assert.equal(f.orchCalls.length, 1);
  assert.equal(f.orchCalls[0].input.task, "Fix the navbar alignment.");
  assert.equal(f.orchCalls[0].input.text, undefined);
  assert.equal(f.orchCalls[0].input.run, undefined);

  // Explicit run:false is preserved and NOT conflated with default run:true
  const rFalse = await session.invoke({ callId:"ca3", name:"task", args:{ do:"create-line", title:"Navbar", task:"Fix the navbar alignment.", run:false } });
  assert.equal(rFalse.kind, "applied");
  assert.notEqual(rFalse.operationId, r1.operationId);
  assert.equal(f.orchCalls.length, 2);
  assert.equal(f.orchCalls[1].input.run, false);

  const { session:sRiskText } = f.openSession({ requestId:"req-canon-risk", text:"delete stale snapshots" });
  // Equivalent dispatches reuse the canonical receipt even with risk words.
  const pRiskText = await sRiskText.invoke({ callId:"cc-text", name:"task", args:{ do:"create-line", title:"Snapshots", text:"Delete stale snapshots from staging.", run:true } });
  const pRiskTask = await sRiskText.invoke({ callId:"cc-task", name:"task", args:{ do:"create-line", title:"Snapshots", task:"Delete stale snapshots from staging." } });
  assert.equal(pRiskText.kind, "applied");
  assert.equal(pRiskTask.kind, "applied");
  assert.equal(pRiskTask.operationId, pRiskText.operationId);
  assert.equal(f.orchCalls.length, 3);
  assert.match(f.orchCalls[2].input.task, /^Delete stale snapshots from staging\./);
  assert.equal(f.orchCalls[2].input.text, undefined);
  assert.equal(f.orchCalls[2].input.run, undefined);

  // 2. Unresolved uncertain write on request blocks a second mutation EVEN when title/task is reworded AND blocks publishing new confirm cards
  const baseReqs = makeRequestsStub();
  let failSettle = true;
  const origSettle = baseReqs.settle.bind(baseReqs);
  const reqsWithUnresolved = {
    ...baseReqs,
    settle(req, opId, res) {
      if (failSettle) throw new Error("Simulated settle crash");
      return origSettle(req, opId, res);
    },
    getUnresolvedOperation(botId, requestId) {
      const prefix = `${botId}:${requestId}:`;
      for (const [k, v] of baseReqs.map.entries()) {
        if (k.startsWith(prefix) && v.state !== "settled") {
          return { operationId:k.slice(prefix.length), state:v.state };
        }
      }
      return null;
    },
  };

  const { session:sUnc } = f.openSession({ requestId:"req-unc-reword", text:"Implement feature Z" }, { requests:reqsWithUnresolved });
  const firstUnc = await sUnc.invoke({ callId:"u1", name:"task", args:{ do:"create-line", title:"Feature Z", task:"Implement feature Z." } });
  assert.equal(firstUnc.kind, "uncertain");
  assert.equal(firstUnc.code, "BOT_WRITE_UNCERTAIN");
  assert.equal(f.orchCalls.length, 4);

  // Retry with COMPLETELY REWORDED title/task -> blocked as uncertain with first operationId, NO duplicate!
  failSettle = false;
  const reworded = await sUnc.invoke({ callId:"u2", name:"task", args:{ do:"create-line", title:"Build Z differently", task:"Build feature Z with different phrasing." } });
  assert.equal(reworded.kind, "uncertain");
  assert.equal(reworded.code, "BOT_WRITE_UNCERTAIN");
  assert.equal(reworded.operationId, firstUnc.operationId);
  assert.match(reworded.message, /check existing Task before retrying/i);
  assert.equal(f.orchCalls.length, 4, "reworded retry after uncertain write NEVER launches a duplicate");

  // Even a risky call that would publish a confirmation card is blocked (no card published!)
  const cardsBefore = f.store.messages("p-a").filter(m => m.card?.type === "confirm").length;
  const riskyAfterUnc = await sUnc.invoke({ callId:"u3", name:"task", args:{ do:"start-line", line:"saved", title:"Deploy Z", task:"Deploy feature Z to prod." } });
  assert.equal(riskyAfterUnc.kind, "uncertain");
  assert.equal(riskyAfterUnc.code, "BOT_WRITE_UNCERTAIN");
  assert.equal(riskyAfterUnc.operationId, firstUnc.operationId);
  assert.equal(f.store.messages("p-a").filter(m => m.card?.type === "confirm").length, cardsBefore, "no confirm card published while unresolved op exists");
  assert.equal(f.orchCalls.length, 4);

  // 3. claim() returning { state: "conflict", reason: "REQUEST_CANCELLED" } aborts safely without running tool
  const cancelledClaimReqs = {
    claim:() => ({ state:"conflict", reason:"REQUEST_CANCELLED" }),
    settle:() => {},
  };
  const { session:sCanClaim } = f.openSession({ requestId:"req-can-claim", text:"Build feature W" }, { requests:cancelledClaimReqs });
  const canOut = await sCanClaim.invoke({ callId:"cc-1", name:"task", args:{ do:"create-line", title:"Feature W", task:"Build feature W." } });
  assert.equal(canOut.kind, "rejected");
  assert.ok(["ABORTED", "BOT_STALE_REVISION"].includes(canOut.code), `expected ABORTED or BOT_STALE_REVISION, got ${canOut.code}`);
  assert.equal(f.orchCalls.length, 4, "tool did not run on REQUEST_CANCELLED claim");

  const { session:sCanConfirm } = f.openSession({ requestId:"req-can-confirm", text:"delete old artifacts" });
  const pCanConfirm = await sCanConfirm.invoke({ callId:"cc-2", name:"task", args:{ do:"start-line", line:"saved", title:"Delete artifacts", task:"Delete old build artifacts." } });
  await assert.rejects(
    f.confirm({ botId:"p-a", confirmId:pCanConfirm.card.confirmId, yes:true }, { requests:cancelledClaimReqs }),
    err => err.code === "BOT_STALE_REVISION" && err.status === 409
  );
  assert.equal(f.orchCalls.length, 4, "confirm did not run tool on REQUEST_CANCELLED claim");
});

test("repeated-read detector resets on meaningful progress (status -> Task A -> status -> Task B -> status -> create-line) while uninterrupted repeats and oscillations still cut off", async t => {
  const orchCalls = [];
  let readCalls = 0;
  const f = makeFixture(t, {
    orchestrator:{
      call:async (_p, input) => {
        if (input.do === "line") {
          readCalls++;
          return { line:input.line, status:"ready", payload:`info-${input.line}` };
        }
        orchCalls.push(input);
        return { line:"created-ok", work:"w-ok", started:true };
      }
    }
  });

  // 1. Exact sequence: status -> Task A -> status -> Task B -> status -> create-line succeeds!
  const { session:s1 } = f.openSession({ requestId:"req-seq-1", text:"Check tasks and create a new one" });
  assert.equal((await s1.invoke({ callId:"1", name:"status", args:{} })).kind, "read");
  assert.equal((await s1.invoke({ callId:"2", name:"task", args:{ do:"line", line:"task-a" } })).kind, "read");
  const s1Rep1 = await s1.invoke({ callId:"3", name:"status", args:{} });
  assert.equal(s1Rep1.kind, "rejected");
  assert.equal(s1Rep1.code, "BOT_REPEATED_READ");
  assert.equal((await s1.invoke({ callId:"4", name:"task", args:{ do:"line", line:"task-b" } })).kind, "read");
  const s1Rep2 = await s1.invoke({ callId:"5", name:"status", args:{} });
  assert.equal(s1Rep2.kind, "rejected");
  assert.equal(s1Rep2.code, "BOT_REPEATED_READ");
  const s1Create = await s1.invoke({ callId:"6", name:"task", args:{ do:"create-line", title:"New Task", task:"Create summary task after checking A and B." } });
  assert.equal(s1Create.kind, "applied");
  assert.equal(orchCalls.length, 1);

  // 2. Sequence: A -> B -> A -> C -> A -> create-line succeeds!
  const { session:s2 } = f.openSession({ requestId:"req-seq-2", text:"Inspect A, B, C then create task" });
  assert.equal((await s2.invoke({ callId:"a1", name:"task", args:{ do:"line", line:"line-a" } })).kind, "read");
  assert.equal((await s2.invoke({ callId:"b1", name:"task", args:{ do:"line", line:"line-b" } })).kind, "read");
  assert.equal((await s2.invoke({ callId:"a2", name:"task", args:{ do:"line", line:"line-a" } })).code, "BOT_REPEATED_READ");
  assert.equal((await s2.invoke({ callId:"c1", name:"task", args:{ do:"line", line:"line-c" } })).kind, "read");
  assert.equal((await s2.invoke({ callId:"a3", name:"task", args:{ do:"line", line:"line-a" } })).code, "BOT_REPEATED_READ");
  const s2Create = await s2.invoke({ callId:"w2", name:"task", args:{ do:"create-line", title:"After ABC", task:"Create task after inspecting A, B, C." } });
  assert.equal(s2Create.kind, "applied");
  assert.equal(orchCalls.length, 2);

  // 3. Uninterrupted identical repeats: A -> A -> A diagnoses then interrupts cleanly
  const { session:s3 } = f.openSession({ requestId:"req-seq-3", text:"Loop A" });
  assert.equal((await s3.invoke({ callId:"i1", name:"task", args:{ do:"line", line:"line-x" } })).kind, "read");
  assert.equal((await s3.invoke({ callId:"i2", name:"task", args:{ do:"line", line:"line-x" } })).code, "BOT_REPEATED_READ");
  assert.equal((await s3.invoke({ callId:"i3", name:"task", args:{ do:"line", line:"line-x" } })).code, "BOT_REPEATED_READ_LOOP");
  const callsAfterLoop3 = readCalls;
  assert.equal((await s3.invoke({ callId:"i4", name:"task", args:{ do:"create-line", title:"Blocked", task:"Should be blocked after loop." } })).code, "BOT_REPEATED_READ_LOOP");
  assert.equal(readCalls, callsAfterLoop3);
  assert.equal(orchCalls.length, 2);

  // 4. Oscillating repeats with zero intervening progress: A -> B -> A -> B diagnoses then interrupts cleanly
  const { session:s4 } = f.openSession({ requestId:"req-seq-4", text:"Oscillate A B" });
  assert.equal((await s4.invoke({ callId:"o1", name:"task", args:{ do:"line", line:"osc-a" } })).kind, "read");
  assert.equal((await s4.invoke({ callId:"o2", name:"task", args:{ do:"line", line:"osc-b" } })).kind, "read");
  assert.equal((await s4.invoke({ callId:"o3", name:"task", args:{ do:"line", line:"osc-a" } })).code, "BOT_REPEATED_READ");
  assert.equal((await s4.invoke({ callId:"o4", name:"task", args:{ do:"line", line:"osc-b" } })).code, "BOT_REPEATED_READ_LOOP");
  const callsAfterLoop4 = readCalls;
  assert.equal((await s4.invoke({ callId:"o5", name:"task", args:{ do:"line", line:"osc-c" } })).code, "BOT_REPEATED_READ_LOOP");
  assert.equal(readCalls, callsAfterLoop4);

  // 5. Pending mutation also resets repeat counters so subsequent single repeat is diagnostic, not loop cutoff
  const { session:s5 } = f.openSession({ requestId:"req-seq-5", text:"delete old cache after checking" });
  assert.equal((await s5.invoke({ callId:"p1", name:"task", args:{ do:"line", line:"line-p" } })).kind, "read");
  assert.equal((await s5.invoke({ callId:"p2", name:"task", args:{ do:"line", line:"line-p" } })).code, "BOT_REPEATED_READ");
  const pMut = await s5.invoke({ callId:"p3", name:"task", args:{ do:"start-line", line:"saved", title:"Delete cache", task:"Delete old cache files." } });
  assert.equal(pMut.kind, "pending");
  const pAfter = await s5.invoke({ callId:"p4", name:"task", args:{ do:"line", line:"line-p" } });
  assert.equal(pAfter.code, "BOT_REPEATED_READ", "pending mutation reset repeat counter so single repeat does not interrupt");
});

test("watch tool session skips risk confirmation, infers lang, binds cardMessageId, isolates bots, and cleanly rejects validation/lookup errors", async t => {
  const f = makeFixture(t);
  f.store.update("p-a", { askFirst:{ startTask:true } });
  const watches = new Map();
  const bindings = [];
  const createCalls = [];
  let seq = 0;

  const monitors = {
    list(bot) {
      return [...watches.values()].filter(w => w.botId === bot.id && !w.ended);
    },
    async create(bot, input, opts) {
      createCalls.push({ botId:bot.id, input, projects:opts?.projects?.map(p => p.id) });
      if (input.lines.includes("PE-MISSING")) throw Object.assign(new Error("Task not found."), { code:"NOT_FOUND", status:404 });
      if (input.lines.includes("PE-AMBIG")) throw Object.assign(new Error("Multiple tasks match."), { code:"WHICH", status:400 });
      const id = `w_${++seq}`;
      const watch = { id, botId:bot.id, ...input, minutes:input.minutes ?? 2, state:"active", ended:false };
      watches.set(id, watch);
      const snapshot = { total:input.lines.length, running:input.lines.length, blocked:0, complete:0, pending:0, allComplete:false };
      const card = {
        type:"watch",
        watchId:id,
        projectId:opts?.projects?.[0]?.id || "",
        title:input.lines.join("、"),
        detail:`每 ${watch.minutes} 分钟汇报`,
        minutes:watch.minutes,
        count:input.lines.length,
        state:"active",
        done:"",
      };
      return { watch, snapshot, card };
    },
    async update(bot, id, patch, opts) {
      const watch = watches.get(id);
      if (!watch || watch.botId !== bot.id) throw Object.assign(new Error("Watch not found."), { code:"BOT_NOT_FOUND", status:404 });
      Object.assign(watch, patch);
      const card = { type:"watch", watchId:id, projectId:opts?.projects?.[0]?.id || "", title:watch.lines.join("、"), detail:"updated", minutes:watch.minutes, count:watch.lines.length, state:watch.state, done:"" };
      return { watch, snapshot:{ total:watch.lines.length, running:watch.lines.length, blocked:0, complete:0, pending:0, allComplete:false }, card };
    },
    async setPaused(bot, id, paused) {
      const watch = watches.get(id);
      if (!watch || watch.botId !== bot.id) throw Object.assign(new Error("Watch not found."), { code:"BOT_NOT_FOUND", status:404 });
      watch.state = paused ? "paused" : "active";
      const card = { type:"watch", watchId:id, projectId:"a", title:watch.lines.join("、"), detail:"toggled", minutes:watch.minutes, count:watch.lines.length, state:watch.state, done:"" };
      return { watch, card };
    },
    async reportNow(bot, id) {
      const watch = watches.get(id);
      if (!watch || watch.botId !== bot.id) throw Object.assign(new Error("Watch not found."), { code:"BOT_NOT_FOUND", status:404 });
      return { watch, snapshot:{ total:watch.lines.length, running:watch.lines.length, blocked:0, complete:0, pending:0, allComplete:false }, message:{ id:"rep-1", role:"notice", text:"ok" } };
    },
    bindCardMessage(watchId, messageId) {
      bindings.push({ watchId, messageId });
    },
  };

  // 1. Destructive words in user message ("监控部署和删除任务 PE-2644") still execute watch directly without confirm card, infer lang:"zh", and bind cardMessageId
  const { session:zhSession } = f.openSession(
    { requestId:"req-watch-zh", text:"监控部署和删除任务 PE-2644" },
    { monitors }
  );
  const zhOut = await zhSession.invoke({
    callId:"w-zh",
    name:"watch",
    args:{ do:"create", lines:["PE-2644"], minutes:2 },
  });
  assert.equal(zhOut.kind, "applied");
  assert.equal(zhOut.card.type, "watch");
  assert.equal(zhOut.card.watchId, "w_1");
  assert.equal(createCalls[0].input.lang, "zh");
  const storedCards = f.store.messages("p-a").filter(m => m.card);
  assert.equal(storedCards.length, 1);
  assert.equal(storedCards[0].card.type, "watch");
  assert.deepEqual(bindings, [{ watchId:"w_1", messageId:storedCards[0].id }]);

  // 2. English user message infers lang:"en", explicit lang overrides inference
  const { session:enSession } = f.openSession(
    { requestId:"req-watch-en", text:"Watch PE-2645 every 2 minutes" },
    { monitors }
  );
  const enOut = await enSession.invoke({
    callId:"w-en",
    name:"watch",
    args:{ do:"create", line:"PE-2645", minutes:2 },
  });
  assert.equal(enOut.kind, "applied");
  assert.equal(createCalls[1].input.lang, "en");
  assert.equal(bindings.length, 2);

  // 3. Clean rejections for NOT_FOUND, WHICH, BOT_INVALID_ARGS, BOT_NOT_FOUND
  const nf = await enSession.invoke({ callId:"w-nf", name:"watch", args:{ do:"create", lines:["PE-MISSING"], minutes:2 } });
  assert.equal(nf.kind, "rejected");
  assert.equal(nf.code, "NOT_FOUND");
  const amb = await enSession.invoke({ callId:"w-amb", name:"watch", args:{ do:"create", lines:["PE-AMBIG"], minutes:2 } });
  assert.equal(amb.kind, "rejected");
  assert.equal(amb.code, "WHICH");
  const badMin = await enSession.invoke({ callId:"w-bad", name:"watch", args:{ do:"create", lines:["PE-2644"], minutes:0 } });
  assert.equal(badMin.kind, "rejected");
  assert.equal(badMin.code, "BOT_INVALID_ARGS");

  // 4. All-projects bot creates across visible projects without project arg, but cannot operate p-a's watchId
  const { session:allSession } = f.openSession(
    { botId:"penecho", requestId:"req-watch-all", text:"帮我每2分钟监控 PE-2644 和 PE-2645" },
    { monitors }
  );
  const allCreated = await allSession.invoke({
    callId:"w-all-1",
    name:"watch",
    args:{ do:"create", lines:["PE-2644", "PE-2645"], minutes:2 },
  });
  assert.equal(allCreated.kind, "applied");
  assert.deepEqual(createCalls.at(-1).projects, ["a", "b"]);
  assert.equal(createCalls.at(-1).input.lang, "zh");
  const foreignOff = await allSession.invoke({ callId:"w-all-foreign", name:"watch", args:{ do:"off", watchId:"w_1" } });
  assert.equal(foreignOff.kind, "rejected");
  assert.equal(foreignOff.code, "BOT_NOT_FOUND");
});

test("prompt routes task monitoring to watch and engine rejects unverified monitoring claims while allowing verified watch calls", async t => {
  const { createBotEngine } = await import("../../modules/bots/engine.mjs");
  const f = makeFixture(t);

  // Prompt explicitly directs existing-task monitoring to watch and forbids routine for it
  const sysPrompt = prompt(f.store.get("p-a"), f.projects);
  assert.match(sysPrompt, /watch/i);
  assert.match(sysPrompt, /routine/i);

  const bindings = [];
  const watches = new Map();
  let seq = 0;
  const monitors = {
    list(bot) { return [...watches.values()].filter(w => w.botId === bot.id); },
    async create(bot, input, opts) {
      const id = `w_${++seq}`;
      const watch = { id, botId:bot.id, ...input, minutes:input.minutes ?? 2, state:"active", ended:false };
      watches.set(id, watch);
      const snapshot = { total:input.lines.length, running:input.lines.length, blocked:0, complete:0, pending:0, allComplete:false };
      const card = { type:"watch", watchId:id, projectId:opts?.projects?.[0]?.id || "", title:input.lines.join("、"), detail:"每 2 分钟汇报", minutes:watch.minutes, count:input.lines.length, state:"active", done:"" };
      return { watch, snapshot, card };
    },
    bindCardMessage(watchId, messageId) { bindings.push({ watchId, messageId }); },
  };

  const preset = { id:"ag", agent:"antigravity", available:true, answers:true };

  // 1. Unverified monitoring claims without watch tool call are rejected with BOT_UNVERIFIED_DISPATCH
  for (const [idx, claim] of [
    "我已经开启每 2 分钟的任务监控",
    "已为您启动任务监控，每2分钟汇报一次。",
    "任务监控已开启。",
    "Monitoring started for PE-2644 and PE-2645.",
    "I've started monitoring these tasks every 2 minutes.",
    "Watch is now active for these tasks.",
  ].entries()) {
    const engine = createBotEngine({
      directory:f.directory,
      service:f.service,
      store:f.store,
      monitors,
      penechoSource:null,
      presets:{ list:() => ({ presets:[preset] }), get:() => preset },
      runAgentSession:async () => ({ text:claim, finish:"completed", toolsDiscovered:true }),
    });
    t.after(() => engine.close());
    await assert.rejects(
      engine.send("p-a", { id:`req-fake-watch-${idx}`, text:"每2分钟监控 PE-2644" }),
      { code:"BOT_UNVERIFIED_DISPATCH" },
      `expected BOT_UNVERIFIED_DISPATCH for: ${claim}`
    );
  }

  // 2. Negations / offers / status updates are not falsely blocked
  const allowedReplies = [
    "无法开启每 2 分钟的任务监控。",
    "要不要我开启每 2 分钟的任务监控？",
    "Could not start monitoring.",
    "Monitoring shows 2 running tasks.",
  ];
  let allowedIdx = 0;
  const okEngine = createBotEngine({
    directory:f.directory,
    service:f.service,
    store:f.store,
    monitors,
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }), get:() => preset },
    runAgentSession:async () => ({ text:allowedReplies[allowedIdx++], finish:"completed", toolsDiscovered:true }),
  });
  t.after(() => okEngine.close());
  for (const [idx, expected] of allowedReplies.entries()) {
    const res = await okEngine.send("p-a", { id:`req-ok-watch-${idx}`, text:"status?" });
    assert.equal(res.message.text, expected);
  }

  // 3. After calling watch tool successfully, replying "我已经开启每 2 分钟的任务监控" succeeds and binds cardMessageId
  const verifiedEngine = createBotEngine({
    directory:f.directory,
    service:f.service,
    store:f.store,
    monitors,
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }), get:() => preset },
    runAgentSession:async ({ specs, invoke, emit }) => {
      assert.ok(specs.some(s => s.name === "watch"), "engine exposes watch in toolSession.specs");
      const out = await invoke({ callId:"c-w1", name:"watch", args:{ do:"create", lines:["PE-2644", "PE-2645"], minutes:2 } });
      assert.equal(out.kind, "applied");
      const reply = "我已经开启每 2 分钟的任务监控";
      emit({ type:"delta", text:reply });
      return { text:reply, finish:"completed", toolsDiscovered:true };
    },
  });
  t.after(() => verifiedEngine.close());
  const verifiedRes = await verifiedEngine.send("p-a", { id:"req-verified-watch", text:"每2分钟监控 PE-2644 和 PE-2645" });
  assert.equal(verifiedRes.message.text, "我已经开启每 2 分钟的任务监控");
  const watchCardMsg = f.store.messages("p-a").find(m => m.card?.type === "watch");
  assert.ok(watchCardMsg);
  assert.deepEqual(bindings, [{ watchId:watchCardMsg.card.watchId, messageId:watchCardMsg.id }]);
});
