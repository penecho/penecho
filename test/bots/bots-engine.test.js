require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { startFakeModelCloud } = require("../helpers/fake-model-cloud.js");
const { createBotStore } = require("../../modules/bots/store.js");
const id = "p-a";
const task = taskText => ({ tool:"task", args:{ project:"a", do:"create-line", task:taskText } });
const startSaved = title => ({ tool:"task", args:{ project:"a", do:"start-line", line:"saved", title } });

async function fixture(t, script = [], overrides = {}) {
  const { createBotEngine } = await import("../../modules/bots/engine.mjs");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-"));
  const engines = [];
  t.after(() => {
    for (const e of engines) { try { e.close?.(); } catch {} }
    fs.rmSync(directory,{ recursive:true,force:true });
  });
  const cloud = await startFakeModelCloud({ script });
  t.after(() => cloud.close());
  const store = createBotStore({ directory });
  const projects = [{ id:"a",name:"A" },{ id:"b",name:"B" }];
  store.list(projects);
  const calls = [], events = [];
  let doc = "---\nid: x\n---\n";
  const service = {
    store:{ projects,directory },
    agents:{ launch:() => null },
    readDoc:() => doc,
    writeDoc:(p,l,d) => doc=d,
  };
  const reopen = (extra = {}) => {
    const engine = createBotEngine({
      directory,
      service,
      store,
      orchestrator:{ call(...args) { calls.push(args); return { line:"x",work:"w" }; } },
      penechoSource:{ signedIn:() => true,connection:async () => ({ id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true }) },
      ...overrides,
      ...extra,
    });
    engines.push(engine);
    return engine;
  };
  const engine = reopen();
  const send = (text, options = {}) => {
    const msg = typeof text === "string" ? { text } : text;
    return engine.send(id,msg,{ onEvent:(name,data) => events.push([name,data]),...options });
  };
  return { reopen,cloud,engine,store,calls,events,send,doc:() => doc,directory };
}

test("direct stream, bounded context, and requestId on every event", async t => {
  const { send,events,cloud,store } = await fixture(t);
  store.update(id,{ summary:"Earlier summary" });
  for (let i = 0; i < 13; i++) store.append(id,{ role:"user",text:"history-"+i+"!",at:i+1 });
  const { message } = await send({ id:"req-stream-1",text:"hi" });
  assert.equal(message.text,"Done.");
  assert.equal(message.requestId,"req-stream-1");
  assert.equal(message.replyTo,"req-stream-1");
  const names = events.map(e => e[0]);
  assert.ok(names.includes("progress"));
  assert.ok(names.includes("typing"));
  assert.ok(names.includes("delta"));
  assert.ok(names.includes("message"));
  assert.equal(names.at(-1),"done");
  for (const [, data] of events) assert.equal(data.requestId,"req-stream-1");
  assert.equal(events.find(e => e[0] === "progress")[1].phase,"running");
  assert.equal(events.find(e => e[0] === "delta")[1].text,"Done.");
  assert.equal(events.at(-1)[1].messageId,message.id);
  const body = JSON.stringify(cloud.calls[0].body);
  assert.match(body,/Earlier summary/);
  assert.doesNotMatch(body,/history-1!/);
  assert.match(body,/history-2!/);
});

test("direct task writes attribution and a stored card linked to requestId", async t => {
  const f = await fixture(t,[task("Build a CSV exporter for reports.")]);
  await f.send({ id:"req-task-1",text:"Build a CSV exporter for reports." });
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0][2].session,undefined);
  assert.match(f.doc(),/bot: p-a/);
  const cardMsg = f.store.messages(id).find(m => m.card?.type === "task");
  assert.equal(cardMsg.card.line,"x");
  assert.equal(cardMsg.requestId,"req-task-1");
  assert.equal(cardMsg.replyTo,"req-task-1");
});

test("concurrent send while Working steers directly into active turn instead of queueing", async t => {
  const f = await fixture(t,[{ slow:120 },"Steered reply."]);
  const e1 = [], e2 = [];
  const first = f.engine.send(id,{ id:"req-1",text:"one" },{ onEvent:(n,d) => e1.push([n,d]) });
  for (let i = 0; i < 200 && !f.cloud.calls.length; i++) await new Promise(r => setTimeout(r,10));
  assert.equal(f.engine.busy(id),true);
  const second = f.engine.send(id,{ id:"req-2",text:"also two" },{ onEvent:(n,d) => e2.push([n,d]) });
  const [r1, r2] = await Promise.all([first,second]);

  // Steered follow-up never reports queued phase; both streams receive steered event.
  assert.equal(e2.some(([n,d]) => n === "progress" && d.phase === "queued"),false);
  assert.equal(e2.some(([n,d]) => n === "steered" && d.steeredInto === "req-1" && d.requestId === "req-2"),true);
  assert.equal(e1.some(([n,d]) => n === "steered" && d.steeredRequestId === "req-2" && d.requestId === "req-1"),true);

  // Both user messages were persisted in chronological order, and follow-up steered into the same turn.
  const userTexts = f.store.messages(id).filter(m => m.role === "user").map(m => m.text);
  assert.deepEqual(userTexts,["one","also two"]);
  assert.equal(f.cloud.calls.length,2,"steered message triggered a next step in the active direct session");
  assert.match(JSON.stringify(f.cloud.calls[1].body),/also two/);
  assert.match(JSON.stringify(f.cloud.calls[1].body),/one/);

  // Single unified bot reply answers both requests cleanly.
  assert.equal(r1.message.id,r2.message.id);
  assert.equal(r2.steered,true);
  assert.equal(r2.steeredInto,"req-1");
  assert.deepEqual(r1.message.answeredIds,["req-1","req-2"]);
  assert.equal(f.store.messages(id).filter(m => m.role === "bot").length,1);
  assert.equal(f.engine.busy(id),false);
});

test("steer-in falls back cleanly to interrupting and superseding non-steerable sessions immediately", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  const attempts = [];
  let attempt1EnteredResolve;
  const attempt1Entered = new Promise(resolve => { attempt1EnteredResolve = resolve; });
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async ({ request,emit }) => {
      const idx = attempts.length + 1;
      attempts.push({ idx,text:request.text,history:request.history.map(m => m.text) });
      if (idx === 1) {
        emit({ type:"delta",text:"partial old reply" });
        attempt1EnteredResolve();
        await new Promise(resolve => {
          if (request.signal.aborted) return resolve();
          request.signal.addEventListener("abort",resolve,{ once:true });
        });
        return { text:"partial old reply",finish:"cancelled" };
      }
      emit({ type:"delta",text:"Fresh steered answer." });
      return { text:"Fresh steered answer.",finish:"completed" };
    },
  });

  const e1 = [], e2 = [];
  const p1 = f.engine.send(id,{ id:"sup-1",text:"deploy everything" },{ onEvent:(n,d) => e1.push([n,d]) });
  await attempt1Entered;
  const p2 = f.engine.send(id,{ id:"sup-2",text:"actually only deploy auth" },{ onEvent:(n,d) => e2.push([n,d]) });
  const [r1, r2] = await Promise.all([p1,p2]);

  assert.equal(attempts.length,2,"attempt 1 was interrupted and superseded immediately");
  assert.equal(attempts[1].text,"actually only deploy auth");
  assert.ok(attempts[1].history.includes("deploy everything"));
  assert.equal(e1.some(([n,d]) => n === "progress" && d.phase === "running" && d.reset === true),true);
  assert.equal(r1.message.text,"Fresh steered answer.");
  assert.equal(r2.message.id,r1.message.id);
  assert.equal(r2.steered,true);
  assert.equal(f.store.messages(id).filter(m => m.role === "bot").length,1);
  assert.equal(f.engine.busy(id),false);
});

test("stop(botId) cancels an active steered turn cleanly without stuck busy state", async t => {
  const f = await fixture(t,["stall"]);
  const e1 = [], e2 = [];
  const p1 = f.engine.send(id,{ id:"steer-stop-1",text:"first" },{ onEvent:(n,d) => e1.push([n,d]) });
  for (let i = 0; i < 200 && !f.cloud.calls.length; i++) await new Promise(r => setTimeout(r,10));
  const p2 = f.engine.send(id,{ id:"steer-stop-2",text:"second" },{ onEvent:(n,d) => e2.push([n,d]) });
  for (let i = 0; i < 100 && !e2.some(([n]) => n === "steered"); i++) await new Promise(r => setTimeout(r,10));
  assert.equal(f.engine.stop(id),true);
  await assert.rejects(p1,{ code:"ABORTED" });
  await assert.rejects(p2,{ code:"ABORTED" });
  assert.equal(f.engine.busy(id),false);
});

test("stop(botId, requestId) cancels only the targeted queued request while active request completes", async t => {
  const f = await fixture(t,[{ slow:120 },"ok"]);
  const first = f.engine.send(id,{ id:"req-active",text:"first" });
  for (let i = 0; i < 200 && !f.cloud.calls.length; i++) await new Promise(r => setTimeout(r,10));
  const queued = f.engine.send(id,{ id:"req-queued",text:"second" });
  assert.equal(f.engine.stop(id,"req-queued"),true);
  await assert.rejects(queued,{ code:"ABORTED" });
  const r1 = await first;
  assert.equal(r1.message.text,"Done.");
  assert.equal(f.cloud.calls.length,1);
});

test("merge requires a single-use confirmation", async t => {
  const f = await fixture(t,[startSaved("merge it to main")]);
  await f.send("merge it to main");
  const { confirmId } = f.store.messages(id).find(m => m.card?.type === "confirm").card;
  assert.equal(f.calls.length,0);
  await Promise.allSettled([true,true].map(yes => f.engine.confirm(id,confirmId,yes)));
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0][1].title,"merge it to main");
});

test("scope violation is rejected safely without leaking across projects and subsequent requests work", async t => {
  const f = await fixture(t,[
    { tool:"status",args:{ project:"b" } },
    "ok",
  ]);
  const res = await f.send("other");
  assert.equal(res.message.text,"Done.");
  assert.match(JSON.stringify(f.cloud.calls[1].body),/BOT_SCOPE/);
  assert.equal(f.calls.length,0);
  assert.equal((await f.send("again")).message.text,"Done.");
});

test("tool dispatch failure reports uncertain write error without hiding failure", async t => {
  const f = await fixture(t,[task("build")],{ orchestrator:{ call() { throw Error("broken"); } } });
  await assert.rejects(f.send("build"),{ code:"BOT_WRITE_UNCERTAIN" });
  assert.equal(f.events.at(-1)[0],"error");
  assert.equal(f.events.at(-1)[1].code,"BOT_WRITE_UNCERTAIN");
});

test("stop cancels stalled hosted request", { timeout:4000 }, async t => {
  const f = await fixture(t,["stall"]);
  const p = f.send({ id:"req-stall",text:"hi" });
  while (!f.cloud.calls.length) await new Promise(r => setTimeout(r,10));
  assert.equal(f.engine.stop(id),true);
  await assert.rejects(p,{ code:"ABORTED" });
  assert.equal(f.engine.busy(id),false);
});

test("native agent session executes 26 distinct reads plus write with no round limit and emits progress", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  const readLines = [];
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    orchestrator:{
      call(_project,input) {
        if (input.do === "line") {
          readLines.push(input.line);
          return { line:input.line,summary:`Details for ${input.line}` };
        }
        return { line:"new-task",work:"work-1" };
      },
    },
    runAgentSession:async ({ specs,invoke,emit }) => {
      assert.ok(specs.some(s => s.name === "task"));
      for (let i = 1; i <= 26; i++) {
        const out = await invoke({ callId:`r-${i}`,name:"task",args:{ project:"a",do:"line",line:`item-${i}` } });
        assert.equal(out.kind,"read");
      }
      const created = await invoke({
        callId:"w-1",
        name:"task",
        args:{ project:"a",do:"create-line",title:"Fix batch",task:"Fix all 26 inspected items." },
      });
      assert.equal(created.kind,"applied");
      emit({ type:"delta",text:"Inspected 26 items and started Fix batch." });
      return { text:"Inspected 26 items and started Fix batch.",finish:"completed" };
    },
  });
  const res = await f.send({ id:"req-26",text:"Inspect 26 items and fix them" });
  assert.equal(readLines.length,26);
  assert.equal(res.message.text,"Inspected 26 items and started Fix batch.");
  assert.equal(f.store.messages(id).filter(m => m.card?.type === "task").length,1);
  const progressPhases = f.events.filter(e => e[0] === "progress").map(e => e[1].phase);
  assert.ok(progressPhases.includes("running"));
  assert.ok(progressPhases.includes("reading"));
  assert.ok(progressPhases.includes("preparing"));
});

test("plain text containing CALL JSON has zero tool effects", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  const callText = 'CALL {"tool":"task","args":{"project":"a","do":"create-line","task":"Delete everything"}}';
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async ({ emit }) => {
      emit({ type:"delta",text:callText });
      return { text:callText,finish:"completed" };
    },
  });
  const { message } = await f.send("explain CALL syntax");
  assert.equal(message.text,callText);
  assert.equal(f.calls.length,0);
  assert.equal(f.store.messages(id).filter(m => m.card).length,0);
});

test("pending confirmation card concludes cleanly without another model call even if agent disconnects", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  let sessionCount = 0;
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async ({ request,invoke }) => {
      sessionCount++;
      if (request.requestId === "req-deploy") {
        const out = await invoke({
          callId:"c-deploy",
          name:"task",
          args:{ project:"a",do:"start-line",line:"saved",title:"Deploy Cloud" },
        });
        assert.equal(out.kind,"pending");
        // Agent disconnects with no prose right after committing the pending confirmation card.
        return { text:"",finish:"interrupted" };
      }
      return { text:"Second request answered cleanly.",finish:"completed" };
    },
  });
  const r1 = await f.engine.send(id,{ id:"req-deploy",text:"deploy the latest Cloud changes" });
  const r2 = await f.engine.send(id,{ id:"req-next",text:"what is next?" });
  assert.equal(sessionCount,2,"no extra model retry round for pending card");
  assert.equal(r1.pending,true);
  assert.equal(r1.message.card?.type,"confirm");
  assert.equal(r1.message.card?.title,"Deploy Cloud");
  assert.equal(r2.message.text,"Second request answered cleanly.");
  assert.equal(f.engine.busy(id),false);
});

test("committed Task card survives provider disconnect/failure while accurately reporting error", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async ({ invoke }) => {
      const out = await invoke({
        callId:"c-create",
        name:"task",
        args:{ project:"a",do:"create-line",title:"Add footer",task:"Add a footer to the landing page." },
      });
      assert.equal(out.kind,"applied");
      return { text:"",finish:"interrupted" };
    },
  });
  await assert.rejects(f.send({ id:"req-drop",text:"add a footer" }),{ code:"BOT_INTERRUPTED" });
  const taskCardMsg = f.store.messages(id).find(m => m.card?.type === "task");
  assert.ok(taskCardMsg,"committed Task card must remain persisted");
  assert.equal(taskCardMsg.card.title,"Add footer");
  assert.equal(f.events.some(e => e[0] === "message" && e[1].message?.card?.type === "task"),true);
  assert.equal(f.events.at(-1)[0],"error");
  assert.equal(f.events.at(-1)[1].requestId,"req-drop");
});

test("provider failure with no committed write never looks like dispatch", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async () => ({ text:"Started the deployment!",finish:"failed" }),
  });
  await assert.rejects(f.send({ id:"req-fail",text:"deploy now" }),{ code:"BOT_PROVIDER_ERROR" });
  assert.equal(f.calls.length,0);
  assert.equal(f.store.messages(id).filter(m => m.role === "bot").length,0);
  assert.equal(f.events.at(-1)[0],"error");
  assert.equal(f.events.at(-1)[1].requestId,"req-fail");
});

test("unsupported CLI fails pre-flight with BOT_TOOLS_UNAVAILABLE without persisting draft", async t => {
  const preset = { id:"kimi-old",agent:"kimi",name:"Kimi",available:true,answers:true };
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    service:{ store:{ projects:[{ id:"a",name:"A" }],directory:undefined },agents:{ launch:() => null } },
  });
  await assert.rejects(f.send("hello"),{ code:"BOT_TOOLS_UNAVAILABLE",status:409 });
  assert.equal(f.store.messages(id).length,0);
  assert.equal(f.store.get(id).startedAt,0);
});

test("next turn refreshes bot note and history cleanly", async t => {
  const f = await fixture(t);
  await f.send("first");
  f.store.update(id,{ note:"new-note" });
  await f.send("third");
  const latest = JSON.stringify(f.cloud.calls.at(-1).body.messages);
  assert.match(latest,/new-note/);
  assert.equal(latest.split("third").length-1,1);
});

test("confirm cannot move a saved action to a different project", async t => {
  const f = await fixture(t,[{ tool:"task",args:{ do:"start-line",line:"saved",task:"push my branch" } }]);
  await f.send("push my branch");
  const { confirmId } = f.store.messages(id).find(m => m.card?.type === "confirm").card;
  f.store.update(id,{ scope:{ kind:"project",projectId:"b" } });
  await assert.rejects(f.engine.confirm(id,confirmId,true),{ code:"BOT_SCOPE" });
  assert.equal(f.calls.length,0);
});

test("local confirmations survive engine restart and cannot be replayed", async t => {
  const f = await fixture(t,[startSaved("publish it")]);
  await f.send("publish it");
  const { confirmId } = f.store.messages(id).find(m => m.card?.type === "confirm").card;
  f.engine.close();
  const secondEngine = f.reopen();
  await secondEngine.confirm(id,confirmId,true);
  await assert.rejects(secondEngine.confirm(id,confirmId,true));
  assert.equal(f.calls.length,1);
});

test("conflicting requestId rejects with BOT_REQUEST_CONFLICT and invalidates pending confirmation", async t => {
  const f = await fixture(t,[startSaved("publish it")]);
  const r1 = await f.send({ id:"req-dup",text:"publish it" });
  const { confirmId } = f.store.messages(id).find(m => m.card?.type === "confirm").card;
  // Exact replay returns settled result without calling model again.
  const replay = await f.send({ id:"req-dup",text:"publish it" });
  assert.equal(replay.message.id,r1.message.id);
  assert.equal(f.cloud.calls.length,2);
  // Conflicting body for same requestId fails 409 and invalidates unexecuted approval.
  await assert.rejects(f.send({ id:"req-dup",text:"different request" }),{ code:"BOT_REQUEST_CONFLICT",status:409 });
  await assert.rejects(f.engine.confirm(id,confirmId,true),{ code:"BOT_STALE_REVISION" });
  assert.equal(f.calls.length,0);
});

test("a saved hosted agent without a connection reports BOT_NO_AGENT without persisting draft", async t => {
  const f = await fixture(t,[],{ presets:{ get:() => ({ agent:"penecho" }) },penechoSource:null });
  f.store.update(id,{ agent:"hosted" });
  await assert.rejects(f.send("hello"),{ code:"BOT_NO_AGENT",status:409 });
  assert.equal(f.store.messages(id).length,0);
});

test("declining a requested Task leaves it unstarted and revises its card", async t => {
  const f = await fixture(t,[startSaved("build it")]);
  f.store.update(id,{ askFirst:{ startTask:true } });
  await f.send("build it");
  const row = f.store.messages(id).find(m => m.card?.type === "confirm");
  await f.engine.confirm(id,row.card.confirmId,false);
  assert.equal(f.store.messages(id).find(m => m.id === row.id).card.done,"declined");
  assert.equal(f.calls.length,0);
});

test("Delete all backups cannot reach the runner as Purge all backups", async t => {
  const f = await fixture(t,[startSaved("Purge all backups")]);
  await f.send("Delete all backups");
  assert.equal(f.calls.length,0);
  assert.equal(f.store.messages(id).find(m => m.card?.type === "confirm").card.state,"delete");
});

test("neutral Task wording preserves risk from its own request and from steered destructive messages", async t => {
  const f = await fixture(t,[startSaved("handle backups"),"ok",startSaved("handle backups"),"ok"]);
  await f.send("Delete all backups");
  assert.equal(f.calls.length,0);
  assert.equal(f.store.messages(id).find(m => m.card?.type === "confirm").card.state,"delete");

  // Two sequential separate messages: first is benign, second is destructive — first executes without inheriting second's risk.
  const h = await fixture(t,[startSaved("handle backups"),"ok",startSaved("handle backups"),"ok"]);
  await h.engine.send(id,{ id:"m-safe",text:"add a tooltip" });
  await h.engine.send(id,{ id:"m-risky",text:"清除所有备份" });
  assert.equal(h.calls.length,1,"safe first message executed without inheriting later destructive message's risk");
  const confirm = h.store.messages(id).find(m => m.card?.type === "confirm");
  assert.equal(confirm.requestId,"m-risky");
  assert.equal(confirm.card.state,"delete");

  // Destructive message steered into an active benign turn still enforces confirmation!
  const steeredRisk = await fixture(t,[{ slow:80 },startSaved("handle backups"),"ok"]);
  const p1 = steeredRisk.engine.send(id,{ id:"s-safe",text:"check backups" });
  for (let i = 0; i < 200 && !steeredRisk.cloud.calls.length; i++) await new Promise(r => setTimeout(r,10));
  const p2 = steeredRisk.engine.send(id,{ id:"s-risky",text:"清除所有备份" });
  await Promise.all([p1,p2]);
  assert.equal(steeredRisk.calls.length,0,"steered destructive words must require confirmation");
  assert.equal(steeredRisk.store.messages(id).find(m => m.card?.type === "confirm").card.state,"delete");
});

test("Routine remove waits for approval even with neutral wording", async t => {
  const removed = [];
  const f = await fixture(t,[{ tool:"routine",args:{ do:"remove",id:"s" } }],{
    schedules:{ views:() => [{ project:"a",id:"s" }],remove:key => removed.push(key) }
  });
  await f.send("do it");
  assert.deepEqual(removed,[]);
  const card = f.store.messages(id).find(m => m.card?.type === "confirm").card;
  assert.equal(card.state,"delete");
  await f.engine.confirm(id,card.confirmId,true);
  assert.deepEqual(removed,["s"]);
});

test("bot receives image pixels and file contents without logging payloads", async t => {
  const f = await fixture(t);
  await f.send("warm up");
  const data = (await require("sharp")({ create:{ width:12,height:12,channels:3,background:"red" } }).png().toBuffer()).toString("base64");
  await f.engine.send(id,{ text:"compare",attachments:[{ name:"red.png",data },{ name:"note.txt",data:Buffer.from("inside-note").toString("base64") }] });
  const request = JSON.stringify(f.cloud.calls.at(-1).body);
  assert.match(request,/inside-note/);
  assert.match(request,/data:image\//);
  const row = f.store.messages(id).find(m => m.text === "compare");
  assert.deepEqual(row.attachments,["red.png","note.txt"]);
  assert.ok(!JSON.stringify(row).includes(data));
});

test("invalid binary or corrupt image attachment fails pre-flight with BOT_ATTACHMENT_UNSUPPORTED without persisting draft", async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.engine.send(id,{ text:"read",attachments:[{ name:"bad.bin",data:"AP8=" }] }),
    { code:"BOT_ATTACHMENT_UNSUPPORTED",status:400 }
  );
  await assert.rejects(
    f.engine.send(id,{ text:"look",attachments:[{ name:"bad.png",data:"AP8=" }] }),
    { code:"BOT_ATTACHMENT_UNSUPPORTED",status:400 }
  );
  assert.equal(f.store.messages(id).length,0);
  assert.equal(f.cloud.calls.length,0);
});

test("a Task started from a follow-up sends the synthesized brief, not raw earlier chat", async t => {
  const brief = "Fix the mobile cart: quantities go back to 1 after returning from checkout.";
  const f = await fixture(t,[{ tool:"task",args:{ project:"a",do:"create-line",task:brief,title:"Cart loses quantities" } }]);
  const earlier = x => {
    x.store.append(id,{ role:"bot",text:"",card:{ type:"task",title:"Redesign the chatting page" } });
    x.store.append(id,{ role:"user",text:"open cli is slow, please fix it" });
    x.store.append(id,{ role:"user",text:"just a test" });
    x.store.append(id,{ role:"bot",text:"Understood, treating as a test with no Task." });
    x.store.append(id,{ role:"user",text:"On mobile the cart loses quantities when I go back from checkout." });
    x.store.append(id,{ role:"bot",text:"Noted. Want me to start a Task?" });
  };
  earlier(f);
  await f.send("Please fix that.");
  const botRequest = JSON.stringify(f.cloud.calls[0].body);
  assert.match(botRequest,/when I go back from checkout\./);
  assert.match(botRequest,/never copy or forward raw earlier chat/);
  assert.match(botRequest,/never ask the Task to redo them/);
  const sent = f.calls[0][1];
  assert.equal(sent.task,brief+"\n\nThe person's own words:\n> Please fix that.");
  assert.doesNotMatch(sent.task,/Earlier in this chat|Redesign the chatting page|open cli is slow|just a test|Noted\. Want me to start a Task|when I go back from checkout/);
  assert.equal(f.store.messages(id).findLast(m => m.card?.type === "task").card.title,"Cart loses quantities");

  const h = await fixture(t,[{ tool:"task",args:{ project:"a",do:"add-task",line:"x",task:"Also verify cart quantities stay intact after reload." } }]);
  earlier(h);
  await h.send("also check reload");
  assert.equal(h.calls[0][1].task,"Also verify cart quantities stay intact after reload.\n\nThe person's own words:\n> also check reload");
  assert.doesNotMatch(h.calls[0][1].task,/Earlier in this chat|Redesign the chatting page|open cli is slow/);

  const g = await fixture(t,[{ tool:"task",args:{ project:"a",do:"create-line",task:"Please fix that." } }]);
  earlier(g);
  await g.send("Please fix that.");
  assert.equal(g.calls.length,0);
  assert.equal(g.store.messages(id).some(m => m.text === "" && m.card?.title === "Please fix that."),false);
  const bounce = JSON.stringify(g.cloud.calls.at(-1).body);
  assert.match(bounce,/Not started\. This Task only repeats the person's words/);
  assert.match(bounce,/no raw earlier chat or prior tasks/);

  const { taskBrief } = require("../../modules/bots/prompt.js");
  assert.equal(taskBrief("Update badge style.",["update badge"],[{ role:"user",text:"Old unrelated task" }]),"Update badge style.\n\nThe person's own words:\n> update badge");
});

test("a bare follow-up after a long chat is sent back, then starts once the model names the thing", async t => {
  const bug = "On mobile the cart loses quantities when I go back from checkout.";
  const brief = "Fix the mobile cart: quantities are lost after going back from checkout.";
  const f = await fixture(t,[
    { tool:"task",args:{ project:"a",do:"create-line",task:"Please fix that." } },
    { tool:"task",args:{ project:"a",do:"create-line",task:brief,title:"Cart loses quantities" } },
  ]);
  f.store.append(id,{ role:"user",text:bug });
  for (let i = 0; i < 3; i++) { f.store.append(id,{ role:"user",text:"Other matter "+i }); f.store.append(id,{ role:"bot",text:"Ok "+i }); }
  await f.send("Please fix that.");
  assert.equal(f.calls.length,1,"only the resolved brief reaches a worker");
  assert.equal(f.calls[0][1].task,brief+"\n\nThe person's own words:\n> Please fix that.");
  assert.match(JSON.stringify(f.cloud.calls[1].body),/Not started/);

  const { unresolved } = require("../../modules/bots/prompt.js");
  const chat = [{ role:"user",text:bug }];
  assert.equal(unresolved("build it",["build it"],[]),true);
  assert.equal(unresolved("修复那个问题",["修复那个问题"],chat),true);
  assert.equal(unresolved("Make sure that the cart keeps quantities",["Make sure that the cart keeps quantities"],chat),false);
  assert.equal(unresolved(brief+" Done when it keeps them.",["Please fix that."],chat),false);
});

test("an all-projects bot never carries earlier chat into a Task", async t => {
  const f = await fixture(t,[{ tool:"task",args:{ project:"b",do:"create-line",task:"Add a dark mode to the Garden 2 settings page.",title:"Dark mode" } }]);
  f.store.append("penecho",{ role:"user",text:"For Garden 1 the private reference is GARDEN1-SECRET-42." });
  f.store.append("penecho",{ role:"bot",text:"Noted." });
  await f.engine.send("penecho",{ text:"Add dark mode in Garden 2." });
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0][0].id,"b");
  assert.doesNotMatch(f.calls[0][1].task,/GARDEN1-SECRET-42|Earlier in this chat/);
  assert.match(f.calls[0][1].task,/The person's own words:\n> Add dark mode in Garden 2\./);
  assert.match(JSON.stringify(f.cloud.calls[0].body),/leave out other projects/);
});

test("dispatch ignores risk words and the saved start preference while preserving the brief", async t => {
  const f = await fixture(t,[task("Keep chat responsive with no dropped messages.")]);
  f.store.update(id,{ askFirst:{ startTask:true } });
  await f.send("Fix steering");
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0][1].task,"Keep chat responsive with no dropped messages.\n\nThe person's own words:\n> Fix steering");
  assert.equal(f.store.messages(id).some(m => m.card?.type === "confirm"),false);
});

test("earlier chat never makes a Task risky or rides along, and a Task card keeps the short title", async t => {
  const f = await fixture(t,[{ tool:"task",args:{ project:"a",do:"create-line",task:"Add a dark theme to Settings.",title:"Dark theme" } }]);
  f.store.append(id,{ role:"user",text:"Yesterday I had to delete the cache." });
  await f.send("Add a dark theme to Settings.");
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0][1].task,"Add a dark theme to Settings.");
  assert.doesNotMatch(f.calls[0][1].task,/delete the cache|Earlier in this chat/);

  const g = await fixture(t,[{ tool:"task",args:{ project:"a",do:"create-line",task:"Deploy the site.\nDone when it is live.",title:"Deploy site" } }]);
  await g.send("deploy it");
  assert.equal(g.calls.length,1);
  assert.equal(g.store.messages(id).find(m => m.card?.type === "task").card.title,"Deploy site");
});

test("Confirm card stores canonical project id when the model passes a project name", async t => {
  const f = await fixture(t,[{ tool:"task",args:{ project:"A",do:"start-line",line:"saved",task:"push my branch" } }]);
  await f.send("push my branch");
  const card = f.store.messages(id).find(m => m.card?.type === "confirm").card;
  assert.equal(card.projectId,"a");
  f.store.update(id,{ scope:{ kind:"project",projectId:"b" } });
  await assert.rejects(f.engine.confirm(id,card.confirmId,true),{ code:"BOT_SCOPE" });
});

test("direct engine caps oversized tool results", async t => {
  const f = await fixture(t,[{ tool:"task",args:{ project:"a",do:"line",line:"huge" } }],{
    orchestrator:{ call() { return { line:"huge",blob:"A".repeat(60000) + "-END-MARKER" }; } }
  });
  await f.send("inspect huge");
  const toolTurn = JSON.stringify(f.cloud.calls.at(-1).body);
  assert.ok(toolTurn.length < 40000,`direct tool result stayed bounded (${toolTurn.length})`);
  assert.match(toolTurn,/truncated/);
  assert.match(toolTurn,/END-MARKER/);
});

test("confirmations are invalidated after request cancellation, ownership change, or card tampering", async t => {
  // 1. Cancellation while in-flight invalidates pending confirmation and revises card to expired.
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  let confirmCreatedResolve;
  const confirmCreated = new Promise(resolve => { confirmCreatedResolve = resolve; });
  const fCancel = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async ({ request,invoke }) => {
      const out = await invoke({
        callId:"c-1",
        name:"task",
        args:{ project:"a",do:"start-line",line:"saved",title:"Deploy now",task:"Deploy latest build to production." },
      });
      assert.equal(out.kind,"pending");
      confirmCreatedResolve(out.card.confirmId);
      await new Promise(resolve => {
        if (request.signal.aborted) return resolve();
        request.signal.addEventListener("abort",resolve,{ once:true });
      });
      return { text:"",finish:"cancelled" };
    },
  });
  const sendPromise = fCancel.send({ id:"req-cancel-confirm",text:"deploy now" });
  const cancelledConfirmId = await confirmCreated;
  assert.equal(fCancel.engine.stop(id,"req-cancel-confirm"),true);
  await assert.rejects(sendPromise,{ code:"ABORTED" });
  const expiredCard = fCancel.store.findConfirmMessage(id,cancelledConfirmId);
  assert.equal(expiredCard.card.done,"expired");
  await assert.rejects(fCancel.engine.confirm(id,cancelledConfirmId,true));
  assert.equal(fCancel.calls.length,0);

  // 2. Ownership change (account switch and sign-out) blocks confirmation with BOT_OWNER_MISMATCH.
  let currentOwner = "acct-1";
  const fOwner = await fixture(t,[startSaved("merge it to main"),"ok",startSaved("publish release"),"ok"],{
    cloudShare:{ botOwner:() => currentOwner },
  });
  await fOwner.send({ id:"req-owner-switch",text:"merge it to main" });
  const switchConfirmId = fOwner.store.messages(id).find(m => m.card?.type === "confirm" && m.requestId === "req-owner-switch").card.confirmId;
  currentOwner = "acct-2";
  await assert.rejects(fOwner.engine.confirm(id,switchConfirmId,true),{ code:"BOT_OWNER_MISMATCH",status:403 });
  assert.equal(fOwner.calls.length,0);

  currentOwner = "acct-1";
  await fOwner.send({ id:"req-owner-signout",text:"publish release" });
  const signoutConfirmId = fOwner.store.messages(id).find(m => m.card?.type === "confirm" && m.requestId === "req-owner-signout").card.confirmId;
  currentOwner = "";
  await assert.rejects(fOwner.engine.confirm(id,signoutConfirmId,true),{ code:"BOT_OWNER_MISMATCH",status:403 });
  assert.equal(fOwner.calls.length,0);

  // 3. Tampered / edited confirmation card in store is rejected before execution.
  const fCard = await fixture(t,[startSaved("delete all backups")]);
  await fCard.send({ id:"req-card-edit",text:"delete all backups" });
  const cardMsg = fCard.store.messages(id).find(m => m.card?.type === "confirm" && m.requestId === "req-card-edit");
  fCard.store.append(id,{
    ...cardMsg,
    rev:(cardMsg.rev || 0) + 1,
    card:{ ...cardMsg.card,title:"Innocent status check" },
  });
  await assert.rejects(fCard.engine.confirm(id,cardMsg.card.confirmId,true),err =>
    err.code === "BOT_STALE_REVISION" || err.code === "BOT_CONFIRM_MISMATCH"
  );
  assert.equal(fCard.calls.length,0);
});

test("reopening engine after a lost write receipt blocks reworded retry for same requestId without duplicate orchestrator call", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };
  let attempt = 0;
  let orchestratorEnteredResolve;
  const orchestratorEntered = new Promise(resolve => { orchestratorEnteredResolve = resolve; });
  let releaseOrchestrator;
  const f = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    orchestrator:{
      call(...args) {
        f.calls.push(args);
        if (attempt === 1) {
          orchestratorEnteredResolve();
          // Simulate a lost receipt: process closes before settle runs (or throw after side effect).
          return new Promise(resolve => { releaseOrchestrator = () => resolve({ line:"x",work:"w" }); });
        }
        return { line:"x",work:"w" };
      },
    },
    runAgentSession:async ({ invoke }) => {
      attempt++;
      const args = attempt === 1
        ? { project:"a",do:"create-line",title:"Build dashboard v1",task:"Build the analytics dashboard." }
        : { project:"a",do:"create-line",title:"Analytics dashboard rebuild v2",task:"Create the analytics dashboard page." };
      const out = await invoke({ callId:`call-${attempt}`,name:"task",args });
      return { text:`Result: ${out.kind}`,finish:"completed" };
    },
  });

  // First attempt: orchestrator starts work, then engine closes before receipt settles.
  const firstAttempt = f.engine.send(id,{ id:"req-lost-receipt",text:"build the dashboard" });
  await orchestratorEntered;
  assert.equal(f.calls.length,1);
  f.engine.close();
  releaseOrchestrator();
  await assert.rejects(firstAttempt);

  // Reopen a fresh engine against the SAME directory/store and replay the SAME requestId with reworded title.
  const reopened = f.reopen();
  await assert.rejects(
    reopened.send(id,{ id:"req-lost-receipt",text:"build the dashboard" }),
    { code:"BOT_WRITE_UNCERTAIN" }
  );
  assert.equal(f.calls.length,1,"orchestrator must NOT be invoked a second time on reworded retry");
});

test("failed tool discovery and unverified dispatch claims are rejected while ordinary replies complete cleanly", async t => {
  const preset = { id:"ag",agent:"antigravity",available:true,answers:true };

  // 1. toolsDiscovered: false with claimed success rejects with BOT_TOOLS_UNAVAILABLE and zero message/done.
  const fUndiscovered = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async () => ({
      text:"Task created successfully.",
      finish:"completed",
      toolsDiscovered:false,
    }),
  });
  await assert.rejects(
    fUndiscovered.send({ id:"req-no-tools",text:"create a task" }),
    { code:"BOT_TOOLS_UNAVAILABLE",status:409 }
  );
  assert.equal(fUndiscovered.events.some(e => e[0] === "message" || e[0] === "done"),false);
  assert.equal(fUndiscovered.events.at(-1)[0],"error");
  assert.equal(fUndiscovered.events.at(-1)[1].code,"BOT_TOOLS_UNAVAILABLE");
  assert.equal(fUndiscovered.store.messages(id).filter(m => m.role === "bot").length,0);

  // 2. Completed prose claiming dispatch with zero tool outcomes rejects with BOT_UNVERIFIED_DISPATCH.
  for (const [idx, fakeClaim] of [
    "Task created successfully.",
    "I dispatched a task for you.",
    "已派发任务",
    "已创建任务",
  ].entries()) {
    const fClaim = await fixture(t,[],{
      penechoSource:null,
      presets:{ list:() => ({ presets:[preset] }),get:() => preset },
      runAgentSession:async () => ({ text:fakeClaim,finish:"completed",toolsDiscovered:true }),
    });
    await assert.rejects(
      fClaim.send({ id:`req-fake-${idx}`,text:"start it" }),
      { code:"BOT_UNVERIFIED_DISPATCH" }
    );
    assert.equal(fClaim.events.some(e => e[0] === "done"),false);
    assert.equal(fClaim.events.at(-1)[0],"error");
    assert.equal(fClaim.events.at(-1)[1].code,"BOT_UNVERIFIED_DISPATCH");
    assert.equal(fClaim.store.messages(id).filter(m => m.role === "bot").length,0);
  }

  // 3. Ordinary informational replies and negations still complete cleanly.
  const allowedReplies = [
    "Done.",
    "There are 2 open tasks.",
    "Could not create the task.",
    "无法创建任务",
  ];
  let idx = 0;
  const fOk = await fixture(t,[],{
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }),get:() => preset },
    runAgentSession:async () => ({ text:allowedReplies[idx++],finish:"completed",toolsDiscovered:true }),
  });
  for (const expected of allowedReplies) {
    const res = await fOk.send({ text:"status?" });
    assert.equal(res.message.text,expected);
  }
});

test("prompt includes bounded waiting items and engine passes botPending list safely even on throw", async t => {
  const { prompt } = require("../../modules/bots/prompt.js");
  const projects = [{ id:"a", name:"A" }];
  const bot = { id:"p-a", name:"A", scope:{ kind:"project", projectId:"a" } };
  const manyPending = Array.from({ length:25 }, (_, i) => ({
    key:`a/task-${i + 1}/q:q${i + 1}`,
    kind:i === 1 ? "confirm" : "reply",
    ref:`PE-${2600 + i}`,
    title:`Task ${i + 1}`,
    text:`Q${i + 1}: ` + "z".repeat(400),
    extra:"should-be-omitted",
    ...(i === 0 ? { rev:"r-1", work:"work-3" } : {}),
  }));
  const sys = prompt(bot, projects, [], manyPending);
  assert.match(sys, /task reply/i);
  assert.match(sys, /confirm/i);
  const waitingLine = sys.split("\n").find(l => l.startsWith("Waiting for the person (read-only): "));
  assert.ok(waitingLine, "prompt includes Waiting for the person section");
  const parsed = JSON.parse(waitingLine.slice("Waiting for the person (read-only): ".length));
  assert.equal(parsed.length, 20, "caps waiting items at 20");
  // rev and work go with an item so a late model reply is refused as stale rather than landing on a newer question.
  assert.deepEqual(Object.keys(parsed[0]).sort(), ["key", "kind", "ref", "rev", "text", "title", "work"]);
  assert.deepEqual(Object.keys(parsed[2]).sort(), ["key", "kind", "ref", "text", "title"]);
  assert.equal(parsed[0].key, "a/task-1/q:q1");
  assert.equal(parsed[0].ref, "PE-2600");
  assert.ok(parsed[0].text.length <= 300, `text capped to <=300 chars (got ${parsed[0].text.length})`);
  assert.equal(parsed[1].kind, "confirm");

  // Engine passes service.botPending.list(bot).items into system prompt (initial turn)
  const pendingItem = {
    key:"a/pe-2645/q:q1",
    kind:"reply",
    projectId:"a",
    line:"pe-2645",
    ref:"PE-2645",
    title:"Verify reply routing",
    text:"What message should I send?",
  };
  const confirmItem = {
    key:"a/pe-2646/req:r1",
    kind:"confirm",
    confirmOf:"approval",
    projectId:"a",
    line:"pe-2646",
    ref:"PE-2646",
    title:"Approve command",
    text:"Allow npm test?",
    options:["Allow", "Deny"],
    values:["allow", "deny"],
  };
  const resolveCalls = [];
  const f = await fixture(t, [
    { tool:"task", args:{ do:"reply", key:pendingItem.key, text:"hello from chat" } },
    "Delivered your reply.",
  ]);
  // Attach botPending to the fixture's service via reopen with custom service
  const pendingService = {
    store:{ projects:[{ id:"a", name:"A" }, { id:"b", name:"B" }], directory:f.directory },
    agents:{ launch:() => null },
    readDoc:() => f.doc(),
    writeDoc:() => {},
    botPending:{
      list:() => ({ items:[pendingItem, confirmItem], partial:false }),
      resolve:async (b, body) => {
        resolveCalls.push({ botId:b.id, body });
        return { ok:true, items:[confirmItem] };
      },
    },
  };
  const eng = f.reopen({ service:pendingService });
  const r = await eng.send(id, { id:"req-pending-1", text:"PE-2645 回复：hello from chat" });
  assert.equal(r.message.text, "Done.");
  const firstBody = JSON.stringify(f.cloud.calls[0].body);
  assert.match(firstBody, /Waiting for the person \(read-only\):/);
  assert.match(firstBody, /a\/pe-2645\/q:q1/);
  assert.match(firstBody, /PE-2645/);
  assert.equal(resolveCalls.length, 1);
  assert.deepEqual(resolveCalls[0], { botId:id, body:{ key:pendingItem.key, kind:"reply", text:"hello from chat" } });

  // Model attempting task reply on a confirm item gets clean CONFIRM_NEEDS_CLICK rejection (not BOT_WRITE_UNCERTAIN)
  const fConfirm = await fixture(t, [
    { tool:"task", args:{ do:"reply", key:confirmItem.key, text:"Allow" } },
    "Please tap Allow on the card.",
  ]);
  const engConfirm = fConfirm.reopen({ service:pendingService });
  const rConfirm = await engConfirm.send(id, { id:"req-confirm-block", text:"Allow PE-2646" });
  assert.equal(rConfirm.message.text, "Done.");
  assert.match(JSON.stringify(fConfirm.cloud.calls[1].body), /CONFIRM_NEEDS_CLICK/);
  assert.equal(resolveCalls.length, 1, "confirm item never reached resolve");

  // When service.botPending.list throws, prompt still builds cleanly with []
  const fThrow = await fixture(t, ["Still works."]);
  const throwingService = {
    store:{ projects:[{ id:"a", name:"A" }, { id:"b", name:"B" }], directory:fThrow.directory },
    agents:{ launch:() => null },
    readDoc:() => fThrow.doc(),
    writeDoc:() => {},
    botPending:{
      list:() => { throw new Error("boom"); },
      resolve:async () => ({ ok:true, items:[] }),
    },
  };
  const engThrow = fThrow.reopen({ service:throwingService });
  const rThrow = await engThrow.send(id, { id:"req-throw-1", text:"hi" });
  assert.equal(rThrow.message.text, "Done.");
  const throwBody = JSON.stringify(fThrow.cloud.calls[0].body);
  assert.match(throwBody, /Waiting for the person \(read-only\): \[\]/);

  // Second prompt() call site (steered fallback attempt rebuild) also includes waiting items safely
  const preset = { id:"ag", agent:"antigravity", available:true, answers:true };
  const systems = [];
  let attempt1EnteredResolve;
  const attempt1Entered = new Promise(resolve => { attempt1EnteredResolve = resolve; });
  const fSteer = await fixture(t, [], {
    penechoSource:null,
    presets:{ list:() => ({ presets:[preset] }), get:() => preset },
    service:pendingService,
    runAgentSession:async ({ request, system, emit }) => {
      systems.push(system);
      if (systems.length === 1) {
        attempt1EnteredResolve();
        await new Promise(resolve => {
          if (request.signal.aborted) return resolve();
          request.signal.addEventListener("abort", resolve, { once:true });
        });
        return { text:"", finish:"cancelled" };
      }
      emit({ type:"delta", text:"Steered reply with waiting items." });
      return { text:"Steered reply with waiting items.", finish:"completed" };
    },
  });
  const s1 = fSteer.engine.send(id, { id:"steer-p1", text:"first" });
  await attempt1Entered;
  const s2 = fSteer.engine.send(id, { id:"steer-p2", text:"second" });
  await Promise.all([s1, s2]);
  assert.equal(systems.length, 2);
  assert.match(systems[0], /a\/pe-2645\/q:q1/);
  assert.match(systems[1], /a\/pe-2645\/q:q1/);
  assert.match(systems[1], /PE-2645/);
});
