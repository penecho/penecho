require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const http = require("node:http");
async function fixture(t,plan = "Free",source) {
  const { createBots } = require("../../modules/bots/http.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-http-"));
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  const events = [], calls = [];
  const api = createBots({ directory,service:{ store:{ projects },agents:{ launch:() => ({ source:source || { signedIn:() => true } }) },eventBus:{ publish:(...args) => events.push(args) } },
    cloudShare:{ accountView:() => ({ plan }),bots:async () => { throw Error("offline"); } },
    createBotEngine:source ? undefined : ({ store }) => ({
      async send(id,input,{ onEvent,signal }) {
        store.append(id,{ ...input,role:"user" });
        onEvent("typing",{});
        if (input.text === "wait") return new Promise(resolve => signal.addEventListener("abort",() => { calls.push("abort"); resolve(); }));
        onEvent("delta",{ text:"secret" });
        const message = store.append(id,{ role:"bot",text:"secret" });
        onEvent("message",{ message });
        onEvent("done",{ messageId:message.id });
        return { message };
      },confirm:(...a) => calls.push(a),stop:id => calls.push(id),busy:() => false
    }),
    readJson:async req => { let body = ""; for await (const c of req) body += c; return JSON.parse(body || "{}"); },
    send:(res,status,data) => res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify(data)) });
  const server = http.createServer((req,res) => {
    const url = new URL(req.url,"http://localhost");
    api.route(req,res,url,url.pathname.split("/").slice(3)).catch(e => res.writeHead(e.status || 500).end(e.message));
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { api.close?.(); server.close(); server.closeAllConnections(); fs.rmSync(directory,{ recursive:true,force:true }); });
  const request = (suffix="",body,method=body ? "POST" : "GET") => fetch("http://127.0.0.1:"+server.address().port+"/api/lines/bots"+suffix,{ method,body:JSON.stringify(body) });
  return { request,events,calls,api,projects,directory };
}
const profile = { name:"Test",scope:{ kind:"project",projectId:"a" } };
test("defaults, real socket stream, private bus, read, confirm, stop and history",async t => {
  const { request,events,calls } = await fixture(t);
  const { bots,limits } = await (await request()).json();
  assert.deepEqual(bots.map(b => b.id),["p-a","canvases","penecho"]);
  assert.deepEqual(limits.local,{ used:0,max:3 });
  assert.equal(calls.length,0);
  const r = await request("/p-a/messages",{ id:"a",text:"hello" });
  assert.match(r.headers.get("content-type"),/text\/event-stream/);
  assert.match(await r.text(),/event: typing.*event: delta.*event: message.*event: done/s);
  assert.equal(events.at(-1)[0],"bot-message");
  assert.deepEqual(Object.keys(events.at(-1)[1]).sort(),["botId","id","role","unread"]);
  assert.equal(events.at(-1)[1].unread,1);
  assert.equal((await (await request("/p-a/messages?after=0&limit=1")).json()).more,true);
  await request("/p-a/read",{ seq:2 });
  assert.equal(events.at(-1)[1].unread,0);
  await request("/p-a/confirm",{ confirmId:"ok",yes:true });
  await request("/p-a/stop",{});
  assert.deepEqual(calls,[["p-a","ok",true],"p-a"]);
});
test("closing stream aborts the turn",async t => {
  const { request,calls } = await fixture(t);
  const r = await request("/penecho/messages",{ text:"wait" });
  await r.body.cancel();
  for (let i=0;i<50 && !calls.length;i++) await new Promise(resolve => setTimeout(resolve,10));
  assert.deepEqual(calls,["abort"]);
});
for (const limit of ["local","sync"]) test("fourth "+limit+" bot is refused",async t => {
  const { request,api } = await fixture(t,limit === "sync" ? "Plus" : "Free");
  for (let i=0;i<4;i++) {
    const { bot } = await (await request("",profile)).json();
    let r = await request("/"+bot.id+"/messages",{ text:"hi" });
    if (limit === "sync") {
      await r.text();
      r = await request("/"+bot.id,{ sync:true },"PATCH");
      if (i<3) assert.ok(api.store.get(bot.id).dirty);
    }
    if (i<3) { assert.equal(r.status,200); await r.text(); continue; }
    assert.equal(r.status,409);
    assert.deepEqual(await r.json(),{ code:"BOT_LIMIT",limit,used:3,max:3,plan:limit === "sync" ? "plus" : "free" });
  }
});
test("CLI watch handles split events, filters bots",async () => {
  const output = [];
  await require("../../apps/cli/bot.js").bot(["watch","p-a"],{ server:() => 1234,output:{ write:x => output.push(x) },
    fetchImpl:async () => new Response(new ReadableStream({ start(c) {
      for (const s of ['event: bot-mess','age\ndata: {"botId":"p-a","role":"notice","unread":1}\n\nevent: bot-message\ndata: {"botId":"other"}\n\n']) c.enqueue(Buffer.from(s));
      c.close();
    } })) });
  assert.equal(output.length,1); assert.match(output[0],/p-a/);
});
test("offline synced bot still streams an answer and remains dirty through archive and restore",async t => {
  const { request,api } = await fixture(t);
  await request("/p-a",{ sync:true },"PATCH");
  const r = await request("/p-a/messages",{ text:"offline" });
  assert.match(await r.text(),/event: done/);
  assert.ok(api.store.get("p-a").dirty);
  assert.ok((await (await request("/p-a",undefined,"DELETE")).json()).bot.archivedAt);
  assert.equal((await (await request("/p-a/restore",{})).json()).bot.archivedAt,0);
  assert.equal((await request("/missing/messages")).status,404);
  assert.equal((await request("/penecho",{ scope:{ kind:"project",projectId:"absent" } },"PATCH")).status,400);
});
test("unavailable explicit agent gets 409 without starting a bot",async t => {
  const { request,api } = await fixture(t);
  await request("/p-a",{ agent:"missing" },"PATCH");
  const r = await request("/p-a/messages",{ text:"hi" });
  assert.equal(r.status,409);
  assert.equal((await r.json()).code,"BOT_NO_AGENT");
  assert.equal(api.store.get("p-a").startedAt,0);
});
test("Part 2 engine streams over HTTP against the local fake model",async t => {
  const cloud = await require("../helpers/fake-model-cloud.js").startFakeModelCloud({ script:[] });
  t.after(() => cloud.close());
  const { request } = await fixture(t,"Free",{ signedIn:() => true,connection:async () => ({
    id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true }) });
  const r = await request("/p-a/messages",{ text:"hi" });
  assert.match(await r.text(),/event: typing.*event: delta.*Done\..*event: done/s);
});
test("engine receives scoped Canvas operations using the project's own Canvas sources",async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-canvas-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const project = { id:"a",name:"Alpha" };
  const source = "files/example/canvas.penecho.json";
  const service = { store:{ projects:[project] },stateOf:p => ({ pictures:p === project ? [{ source,title:"Example" }] : [] }),
    request:(p,body) => body };
  let canvas;
  const api = createBots({ directory,service,readJson:async () => ({}),send:() => {},
    createBotEngine:deps => { canvas = deps.canvas; return { stop() {} }; } });
  await api.route({ method:"POST" },{},null,["bots","p-a","stop"]);
  assert.equal(canvas.list(project)[0].id,source);
  assert.equal((await canvas.draw(project,{ id:source,prompt:"a tree" })).canvas,source);
  await assert.rejects(async () => canvas.explain(project,{ id:"elsewhere" }),/Canvas/);
});
test("never-synced chat cannot move to another account or upload after project relinking",async t => {
  const { request,api,projects,directory } = await fixture(t);
  projects.push({ id:"b",name:"Beta",cloud:{ owner:"two",sync:true } });
  const { bot } = await (await request("",profile)).json();
  await (await request("/"+bot.id+"/messages",{ text:"private" })).text();
  const move = await request("/"+bot.id,{ scope:{ kind:"project",projectId:"b" },sync:true },"PATCH");
  assert.equal(move.status,409);
  assert.match((await move.json()).error,/account/i);
  assert.equal(api.store.get(bot.id).scope.projectId,"a");
  projects[0].cloud.owner = "two";
  api.store.update(bot.id,{ sync:true });
  const sent = [];
  await require("../../modules/bots/sync.js").createBotSync({ directory,store:api.store,projects,
    cloudShare:{ botOwner:() => "two",bots:async body => sent.push(body) } }).retry();
  assert.deepEqual(sent,[]);
});
test("Cloud decline reaches the real Mac engine and returns a final card and acknowledgment",async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-confirm-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const projects = [{ id:"a",name:"Alpha",cloud:{ owner:"one",sync:true } }];
  const decision = { id:crypto.randomUUID(),confirmId:crypto.randomUUID(),yes:false };
  const sent = [];
  const cloudShare = { accountView:() => ({}),bots:async ({ bots }) => {
    const [row] = bots;
    sent.push(row);
    return { bots:[{ profile:row.profile,decisions:sent.length === 1 ? [decision] : [] }] };
  } };
  const service = { store:{ directory,projects },eventBus:{ publish() {} } };
  const api = require("../../modules/bots/http.js").createBots({ directory,service,cloudShare });
  t.after(() => api.close?.());
  api.store.update("p-a",{ sync:true });
  const message = api.store.append("p-a",{ role:"bot",card:{ type:"confirm",confirmId:decision.confirmId,done:"" } });
  const pending = path.join(directory,"bots","pending");
  fs.mkdirSync(pending,{ recursive:true });
  fs.writeFileSync(path.join(pending,decision.confirmId),JSON.stringify({
    bound:true,confirmId:decision.confirmId,botId:"p-a",requestId:"req-cloud-1",revision:0,owner:"one",
    name:"task",args:{ do:"create-line",project:"a",task:"merge it" },fingerprint:"fp-1",
    message,until:Date.now()+60000
  }));
  await api.retry();
  assert.deepEqual(sent[1].decisionAcks,[decision.id]);
  assert.equal(sent[1].messages[0].card.done,"declined");
  assert.equal(fs.existsSync(path.join(pending,decision.confirmId)),false);
});
test("only explicit sync changes advance the profile sync clock",async t => {
  const { request } = await fixture(t);
  const patch = async body => (await (await request("/p-a",body,"PATCH")).json()).bot;
  const { syncAt } = await patch({ sync:true });
  assert.ok(syncAt > 0);
  await (await request("/p-a/messages",{ text:"local" })).text();
  await request("/p-a/read",{});
  assert.equal((await patch({ name:"Renamed",sync:true })).syncAt,syncAt);
  const disabled = await patch({ sync:false });
  assert.ok(disabled.syncAt > syncAt);
  assert.ok((await patch({ sync:true })).syncAt > disabled.syncAt);
});
test("a bot can be shown in the sidebar and the choice survives a reload",async t => {
  const { request,api } = await fixture(t);
  const patch = async body => request("/p-a",body,"PATCH");
  assert.equal((await (await request()).json()).bots.find(b => b.id === "p-a").pinned,false);
  const r = await patch({ pinned:true });
  assert.equal(r.status,200);
  assert.equal((await r.json()).bot.pinned,true);
  assert.equal(api.store.get("p-a").pinned,true);
  assert.equal((await patch({ pinned:"yes" })).status,400);
  assert.equal((await (await patch({ name:"Renamed" })).json()).bot.pinned,true);
  assert.equal((await (await patch({ pinned:false })).json()).bot.pinned,false);
});
test("attachment-only bot messages are accepted and unsafe names or corrupt data rejected",async t => {
  const {request} = await fixture(t);
  for (const [name,data,status] of [["../file","YQ==",400],["a","?",400],["a","YQ==",200]]) {
    const response = await request("/p-a/messages",{text:"",attachments:[{name,data}]});
    assert.equal(response.status,status);
    await response.text();
  }
});
test("a file without a caption reaches the model and only its name remains in history",async t => {
  const cloud = await require("../helpers/fake-model-cloud.js").startFakeModelCloud({script:[]});
  t.after(()=>cloud.close());
  const {request} = await fixture(t,"Free",{signedIn:()=>true,connection:async()=>({
    id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true })});
  const data = Buffer.from("file-only-content").toString("base64");
  const response = await request("/p-a/messages",{text:"",attachments:[{name:"note.txt",data}]});
  assert.match(await response.text(),/event: done/);
  assert.match(JSON.stringify(cloud.calls[0].body),/file-only-content/);
  const {messages} = await (await request("/p-a/messages")).json();
  assert.deepEqual(messages[0].attachments,["note.txt"]);
  assert.ok(!JSON.stringify(messages).includes(data));
});
test("rejected bot attachments leave history and Free slots untouched before retry",async t => {
  const cloud = await require("../helpers/fake-model-cloud.js").startFakeModelCloud({script:[]});
  t.after(()=>cloud.close());
  const {request} = await fixture(t,"Free",{signedIn:()=>true,connection:async()=>({
    id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true })});
  const used = async () => (await (await request()).json()).limits.local.used;
  const history = async () => (await (await request("/canvases/messages")).json()).messages;
  const send = async (name,data) => request("/canvases/messages",{text:"read",attachments:[{name,data}]});
  assert.equal(await used(),0);
  for (const name of ["bad.bin","bad.png"]) {
    const res = await send(name,"AP8=");
    assert.equal(res.status,400);
    assert.equal((await res.json()).code,"BOT_ATTACHMENT_UNSUPPORTED");
    assert.deepEqual(await history(),[]);
    assert.equal(await used(),0);
  }
  assert.equal(cloud.calls.length,0);
  assert.match(await (await send("note.txt","YQ==")).text(),/event: done/);
  assert.equal((await history()).filter(m=>m.role==="user").length,1);
  assert.equal(await used(),1);
});
test("image attachments are saved and served for chat history previews",async t => {
  const cloud = await require("../helpers/fake-model-cloud.js").startFakeModelCloud({script:[]});
  t.after(()=>cloud.close());
  const {request} = await fixture(t,"Free",{signedIn:()=>true,connection:async()=>({
    id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true })});
  const png = await require("sharp")({ create:{ width:2,height:2,channels:4,background:{ r:255,g:0,b:0,alpha:1 } } }).png().toBuffer();
  const response = await request("/p-a/messages",{text:"look",attachments:[{name:"red.png",data:png.toString("base64")}]});
  assert.match(await response.text(),/event: done/);
  const {messages} = await (await request("/p-a/messages")).json();
  const userMsg = messages.find(m=>m.role==="user");
  assert.deepEqual(userMsg.attachments,["red.png"]);
  assert.equal(userMsg.files.length,1);
  assert.equal(userMsg.files[0].image,true);
  assert.equal(userMsg.files[0].name,"red.png");
  const picRes = await request("/p-a/files/"+encodeURIComponent(userMsg.files[0].id));
  assert.equal(picRes.status,200);
  assert.equal(picRes.headers.get("content-type"),"image/png");
  assert.deepEqual(Buffer.from(await picRes.arrayBuffer()),png);
  const badRes = await request("/p-a/files/..%2Fsecret.png");
  assert.equal(badRes.status,404);
});
test("bots pick up penechoSource after startup readiness and log turn errors", async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-late-src-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const projects = [{ id:"a",name:"Alpha" }];
  let ready = false;
  const source = { signedIn:() => true,connection:async () => { throw Object.assign(Error("boom"),{ code:"BOT_BOOM" }); } };
  const cliPreset = { id:"c",agent:"codex",name:"Codex",available:true,answers:true };
  const logged = [];
  const api = createBots({
    directory,
    service:{ store:{ projects,directory },agents:{ launch:() => ready ? { source } : null },
      presets:{ list:() => ({ presets:[cliPreset],default:"c" }),get:() => cliPreset },eventBus:{ publish() {} } },
    log:entry => logged.push(entry),
    readJson:async req => { let body = ""; for await (const c of req) body += c; return JSON.parse(body || "{}"); },
    send:(res,status,data) => res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify(data))
  });
  const server = http.createServer((req,res) => {
    const url = new URL(req.url,"http://localhost");
    api.route(req,res,url,url.pathname.split("/").slice(3)).catch(e => res.writeHead(e.status || 500).end(e.message));
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { api.close?.(); server.close(); server.closeAllConnections(); });
  const getModel = async () => (await (await fetch("http://127.0.0.1:"+server.address().port+"/api/lines/bots")).json()).bots.find(b => b.id==="p-a").model;
  assert.equal((await getModel()).slow,true);
  ready = true;
  assert.deepEqual(await getModel(),{ label:"PenEcho Cloud",slow:false });
  const res = await fetch("http://127.0.0.1:"+server.address().port+"/api/lines/bots/p-a/messages",{ method:"POST",body:JSON.stringify({ text:"hi" }) });
  assert.match(await res.text(),/event: error.*boom/s);
  assert.deepEqual(logged,[{ type:"bot-error",bot:"p-a",code:"BOT_BOOM",message:"boom" }]);
});

test("SSE events steer follow-ups into active turn, support stop, keep steered turn alive across single disconnect, and reject conflicting IDs", async t => {
  const cloud = await require("../helpers/fake-model-cloud.js").startFakeModelCloud({ script:[{ slow:150 },"Steered ok"] });
  t.after(() => cloud.close());
  const { request } = await fixture(t,"Free",{
    signedIn:() => true,
    connection:async () => ({ id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true }),
  });
  const parseSse = raw => raw.split(/\r?\n\r?\n/).filter(Boolean).map(frame => {
    const event = /^event:\s*(\w+)/m.exec(frame)?.[1];
    const data = JSON.parse(frame.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5)).join("\n"));
    return { event,data };
  });

  // Start request 1 (slow), then steer request 2 into it while Working.
  const p1 = request("/p-a/messages",{ id:"http-r1",text:"first" });
  for (let i = 0; i < 100 && !cloud.calls.length; i++) await new Promise(r => setTimeout(r,10));
  const p2 = request("/p-a/messages",{ id:"http-r2",text:"second" });

  const [r1, r2] = await Promise.all([p1,p2]);
  const e1 = parseSse(await r1.text());
  const e2 = parseSse(await r2.text());

  assert.ok(e1.every(e => e.data.requestId === "http-r1"));
  assert.ok(e1.some(e => e.event === "progress" && e.data.phase === "running"));
  assert.ok(e1.some(e => e.event === "steered" && e.data.steeredRequestId === "http-r2"));
  assert.equal(e1.at(-1).event,"done");

  assert.ok(e2.every(e => e.data.requestId === "http-r2"));
  assert.equal(e2.some(e => e.event === "progress" && e.data.phase === "queued"),false);
  assert.ok(e2.some(e => e.event === "steered" && e.data.steeredInto === "http-r1"));
  assert.equal(e2.at(-1).event,"done");

  // Conflicting body for an existing requestId returns HTTP 409 BOT_REQUEST_CONFLICT before opening SSE.
  const conflict = await request("/p-a/messages",{ id:"http-r1",text:"mutated text" });
  assert.equal(conflict.status,409);
  assert.equal((await conflict.json()).code,"BOT_REQUEST_CONFLICT");

  // Disconnecting request A's stream while steered request B is still attached keeps the steered turn alive for B!
  cloud.script([{ slow:180 },"Still alive"]);
  const slowA = request("/p-a/messages",{ id:"http-drop-a",text:"will disconnect" });
  for (let i = 0; i < 100 && !cloud.calls.length; i++) await new Promise(r => setTimeout(r,10));
  const steeredB = request("/p-a/messages",{ id:"http-keep-b",text:"stays alive" });
  await new Promise(r => setTimeout(r,25));
  const resA = await slowA;
  await resA.body.cancel();
  const resB = await steeredB;
  const eB = parseSse(await resB.text());
  assert.ok(eB.some(e => e.event === "steered" && e.data.steeredInto === "http-drop-a"));
  assert.equal(eB.at(-1).event,"done");
  assert.equal(eB.at(-1).data.requestId,"http-keep-b");

  // POST /stop stops an active steered turn cleanly.
  cloud.script(["stall"]);
  const stall1 = request("/p-a/messages",{ id:"http-stop-1",text:"stalling" });
  for (let i = 0; i < 100 && !cloud.calls.length; i++) await new Promise(r => setTimeout(r,10));
  const stall2 = request("/p-a/messages",{ id:"http-stop-2",text:"steer during stall" });
  await new Promise(r => setTimeout(r,25));
  const stopRes = await request("/p-a/stop",{ requestId:"http-stop-1" });
  assert.equal(stopRes.status,200);
  assert.equal((await stopRes.json()).stopped,true);
  const [s1, s2] = await Promise.all([stall1,stall2]);
  assert.equal(parseSse(await s1.text()).at(-1).data.code,"ABORTED");
  assert.equal(parseSse(await s2.text()).at(-1).data.code,"ABORTED");
});

test("pre-flight BOT_TOOLS_UNAVAILABLE maps cleanly to HTTP 409 without persisting draft", async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-http-cap-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const projects = [{ id:"a",name:"Alpha" }];
  const unsupportedPreset = { id:"kimi-old",agent:"kimi",name:"Kimi",available:true,answers:true };
  const api = createBots({
    directory,
    service:{
      store:{ projects,directory },
      agents:{ launch:() => null },
      presets:{ list:() => ({ presets:[unsupportedPreset],default:"kimi-old" }),get:id => id === "kimi-old" ? unsupportedPreset : null },
      eventBus:{ publish() {} },
    },
    readJson:async req => { let body = ""; for await (const c of req) body += c; return JSON.parse(body || "{}"); },
    send:(res,status,data) => res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify(data)),
  });
  const server = http.createServer((req,res) => {
    const url = new URL(req.url,"http://localhost");
    api.route(req,res,url,url.pathname.split("/").slice(3)).catch(e => res.writeHead(e.status || 500).end(e.message));
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { api.close?.(); server.close(); server.closeAllConnections(); });
  const r = await fetch("http://127.0.0.1:"+server.address().port+"/api/lines/bots/p-a/messages",{
    method:"POST",body:JSON.stringify({ text:"hello" }),
  });
  assert.equal(r.status,409);
  assert.equal((await r.json()).code,"BOT_TOOLS_UNAVAILABLE");
  assert.equal(api.store.messages("p-a").length,0);
});

test("HTTP wires cloudShare into engine so account switch rejects pending confirm with 403 and close() releases store cleanly", async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const cloud = await require("../helpers/fake-model-cloud.js").startFakeModelCloud({
    script:[{ tool:"task",args:{ project:"a",do:"start-line",line:"saved",task:"merge it to main" } }],
  });
  t.after(() => cloud.close());
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-http-owner-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"acct-1" } }];
  let currentOwner = "acct-1";
  const orchestratorCalls = [];
  const api = createBots({
    directory,
    cloudShare:{
      accountView:() => ({ plan:"Free" }),
      botOwner:() => currentOwner,
      bots:async () => { throw Error("offline"); },
    },
    service:{
      store:{ projects,directory },
      orchestrator:{ call(...args) { orchestratorCalls.push(args); return { line:"x",work:"w" }; } },
      readDoc:() => "---\nid: x\n---\n",
      writeDoc:() => {},
      agents:{
        launch:() => ({
          source:{
            signedIn:() => true,
            connection:async () => ({
              id:"fake",apiUrl:cloud.origin,apiModel:"fake",apiKey:"test",apiFormat:"openai",hosted:true,
            }),
          },
        }),
      },
      eventBus:{ publish() {} },
    },
    readJson:async req => { let body = ""; for await (const c of req) body += c; return JSON.parse(body || "{}"); },
    send:(res,status,data) => res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify(data)),
  });
  const server = http.createServer((req,res) => {
    const url = new URL(req.url,"http://localhost");
    api.route(req,res,url,url.pathname.split("/").slice(3)).catch(e => {
      res.writeHead(e.status || 500,{"content-type":"application/json"}).end(JSON.stringify({ code:e.code || "BOT_ERROR",error:e.message }));
    });
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { api.close?.(); server.close(); server.closeAllConnections(); });
  const base = "http://127.0.0.1:"+server.address().port+"/api/lines/bots";

  const sendRes = await fetch(base+"/p-a/messages",{ method:"POST",body:JSON.stringify({ id:"http-owner-1",text:"merge it to main" }) });
  assert.equal(sendRes.status,200);
  await sendRes.text();
  const { messages } = await (await fetch(base+"/p-a/messages")).json();
  const confirmCard = messages.find(m => m.card?.type === "confirm");
  assert.ok(confirmCard);

  // Switch local Cloud account before approval -> must fail with 403 BOT_OWNER_MISMATCH.
  currentOwner = "acct-2";
  const confirmRes = await fetch(base+"/p-a/confirm",{
    method:"POST",
    body:JSON.stringify({ confirmId:confirmCard.card.confirmId,yes:true }),
  });
  assert.equal(confirmRes.status,403);
  assert.equal((await confirmRes.json()).code,"BOT_OWNER_MISMATCH");
  assert.equal(orchestratorCalls.length,0);

  // close() cleanly closes store + engine + sync and is idempotent.
  api.close();
  api.close();
});

test("GET and POST /api/lines/bots/:id/pending handle 200, 404, 409 without invoking the bot engine", async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-http-pending-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const projects = [{ id:"a",name:"Alpha" },{ id:"cold",name:"Cold" }];
  let engineCreated = 0;
  const answerCalls = [];
  const approvalReq = {
    id:"req-http-1",requestType:"approval",toolName:"Bash",toolInput:"npm test",at:2000,
    questions:[{ id:"approve-req-http-1",text:"Allow Bash: npm test",multiSelect:false,options:["Allow","Deny"],optionValues:["allow","deny"] }]
  };
  const groupReq = {
    id:"req-group-1",requestType:"question",at:2500,
    questions:[
      { id:"gq1",text:"Pick env?",options:["Dev","Prod"] },
      { id:"gq2",text:"Reason?",options:[] },
    ]
  };
  const heldMap = new Map([["req-http-1",approvalReq]]);
  const groupMap = new Map([["req-group-1",groupReq]]);
  const lines = [
    { id:"t1",slug:"t1",code:"PE-901",title:"Wait Reply",status:"waiting",why:"What next?",statusAt:1000,questionRev:"rev-1",
      questions:[],stations:[{ id:"work-1",kind:"work",state:"wait",questionRev:"rev-1" }] },
    { id:"t2",slug:"t2",code:"PE-902",title:"Need Approval",status:"waiting",statusAt:2000,
      questions:[],stations:[{ id:"work-1",kind:"work",state:"wait",asked:true }] },
    { id:"t2b",slug:"t2b",code:"PE-904",title:"Grouped Req",status:"waiting",statusAt:2500,
      questions:[],stations:[{ id:"work-1",kind:"work",state:"wait",asked:true }] },
    { id:"t3",slug:"t3",code:"PE-903",title:"Stale Task",status:"waiting",statusAt:3000,questionRev:"rev-stale",
      questions:[{ id:"q1",workId:"work-1",text:"Pick?",options:["X","Y"] }],stations:[{ id:"work-1",kind:"work",state:"wait" }] },
  ];
  const service = {
    store:{ projects,directory },
    states:new Map([["a",{ state:{ lines } }]]),
    heldWorks:(p,slug) => slug === "t2" ? [{ stepId:"work-1",launchId:"l-1",pendingRequests:heldMap }]
      : slug === "t2b" ? [{ stepId:"work-1",launchId:"l-g",pendingRequests:groupMap }] : [],
    eventBus:{ publish() {} },
    answer:async (p,slug,qid,text,extra) => {
      answerCalls.push({ slug,qid,text,extra });
      if (slug === "t3") {
        lines[3].questions = [];
        lines[3].stations[0].state = "active";
        throw Object.assign(new Error("Question changed"),{ code:"STALE_QUESTION",status:409 });
      }
      if (slug === "t2") heldMap.delete("req-http-1");
      if (slug === "t2b") groupMap.delete("req-group-1");
      if (slug === "t1") lines[0].stations[0].state = "active";
      return { ok:true };
    },
  };
  const api = createBots({
    directory,service,
    createBotEngine:() => { engineCreated++; return {}; },
    readJson:async req => { let body = ""; for await (const c of req) body += c; return JSON.parse(body || "{}"); },
    send:(res,status,data) => res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify(data)),
  });
  assert.ok(api.pending);
  assert.equal(service.botPending,api.pending);
  const server = http.createServer((req,res) => {
    const url = new URL(req.url,"http://localhost");
    api.route(req,res,url,url.pathname.split("/").slice(3)).catch(e => {
      res.writeHead(e.status || 500,{"content-type":"application/json"}).end(JSON.stringify({ code:e.code || "BOT_ERROR",error:e.message }));
    });
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { api.close?.(); server.close(); server.closeAllConnections(); });
  const req = (suffix,body,method = body ? "POST" : "GET") =>
    fetch("http://127.0.0.1:"+server.address().port+"/api/lines/bots"+suffix,{ method,body:body ? JSON.stringify(body) : undefined });

  // GET 200
  const listRes = await req("/p-a/pending");
  assert.equal(listRes.status,200);
  const listData = await listRes.json();
  assert.equal(listData.partial,false);
  assert.equal(listData.items.length,5);

  // GET 404 unknown bot
  assert.equal((await req("/missing/pending")).status,404);

  // POST 404 NOT_PENDING
  const notFound = await req("/p-a/pending",{ key:"a/nope/q:x",kind:"reply",text:"hi" });
  assert.equal(notFound.status,404);
  assert.equal((await notFound.json()).code,"NOT_PENDING");

  // POST 409 CONFIRM_NEEDS_CLICK (work-qualified request key)
  const needsClick = await req("/p-a/pending",{ key:"a/t2/req:work-1:req-http-1",kind:"reply",text:"yes" });
  assert.equal(needsClick.status,409);
  assert.equal((await needsClick.json()).code,"CONFIRM_NEEDS_CLICK");

  // POST 409 GROUP_INCOMPLETE on typed reply to multi-question request without sibling answers
  const groupInc = await req("/p-a/pending",{ key:"a/t2b/req:work-1:req-group-1:gq2",kind:"reply",text:"Need deploy" });
  assert.equal(groupInc.status,409);
  assert.equal((await groupInc.json()).code,"GROUP_INCOMPLETE");

  // POST 409 STALE via stale work/rev on penecho bot (which has cold project -> partial:true)
  const staleBound = await req("/penecho/pending",{ key:"a/t1/q:__waiting__",work:"work-0",rev:"rev-0",kind:"reply",text:"old" });
  assert.equal(staleBound.status,409);
  const staleBoundData = await staleBound.json();
  assert.equal(staleBoundData.code,"STALE");
  assert.equal(staleBoundData.partial,true);
  assert.ok(Array.isArray(staleBoundData.items));

  // POST 409 STALE with fresh items and partial:false
  const staleRes = await req("/p-a/pending",{ key:"a/t3/q:q1",kind:"reply",answers:{ q1:"X" } });
  assert.equal(staleRes.status,409);
  const staleData = await staleRes.json();
  assert.equal(staleData.code,"STALE");
  assert.equal(staleData.partial,false);
  assert.equal(staleData.items.length,4);
  assert.ok(!staleData.items.some(i => i.line === "t3"));

  // POST 200 reply on penecho bot keeps partial:true
  const okReply = await req("/penecho/pending",{ key:"a/t1/q:__waiting__",work:"work-1",rev:"rev-1",kind:"reply",text:"Proceed" });
  assert.equal(okReply.status,200);
  const okReplyData = await okReply.json();
  assert.equal(okReplyData.ok,true);
  assert.equal(okReplyData.partial,true);
  assert.equal(okReplyData.items.length,3);

  // POST 200 grouped reply with typed text + sibling answer keeps partial:false
  const okGroup = await req("/p-a/pending",{ key:"a/t2b/req:work-1:req-group-1:gq2",work:"work-1",rev:"l-g",kind:"reply",text:"Release",answers:{ gq1:"Prod" } });
  assert.equal(okGroup.status,200);
  const okGroupData = await okGroup.json();
  assert.equal(okGroupData.ok,true);
  assert.equal(okGroupData.partial,false);
  assert.equal(okGroupData.items.length,1);

  // POST 200 confirm keeps partial:false
  const okConfirm = await req("/p-a/pending",{ key:"a/t2/req:work-1:req-http-1",work:"work-1",rev:"l-1",kind:"confirm",value:"allow" });
  assert.equal(okConfirm.status,200);
  const okConfirmData = await okConfirm.json();
  assert.equal(okConfirmData.ok,true);
  assert.equal(okConfirmData.partial,false);
  assert.equal(okConfirmData.items.length,0);

  // Engine was never started for any pending GET/POST.
  assert.equal(engineCreated,0);
});

test("POST /api/lines/bots/:id/pending kind:dismiss hides item, returns dismissed, 404s unknown key, and persists across restart", async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-http-dismiss-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const projects = [{ id:"a",name:"Alpha" }];
  let answerCalls = 0, engineCreated = 0;
  const lines = [
    { id:"t1",slug:"t1",code:"PE-950",title:"Dismiss Me",status:"waiting",why:"Need reply",statusAt:1000,questionRev:"rev-1",
      questions:[],stations:[{ id:"work-1",kind:"work",state:"wait",questionRev:"rev-1" }] },
  ];
  const makeService = () => ({
    store:{ projects,directory },
    states:new Map([["a",{ state:{ lines } }]]),
    heldWorks:() => [],
    eventBus:{ publish() {} },
    answer:async () => { answerCalls++; return { ok:true }; },
  });
  const startServer = async () => {
    const api = createBots({
      directory,
      service:makeService(),
      createBotEngine:() => { engineCreated++; return {}; },
      readJson:async req => { let body = ""; for await (const c of req) body += c; return JSON.parse(body || "{}"); },
      send:(res,status,data) => res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify(data)),
    });
    const server = http.createServer((req,res) => {
      const url = new URL(req.url,"http://localhost");
      api.route(req,res,url,url.pathname.split("/").slice(3)).catch(e => {
        res.writeHead(e.status || 500,{"content-type":"application/json"}).end(JSON.stringify({ code:e.code || "BOT_ERROR",error:e.message }));
      });
    });
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    const req = (suffix,body,method = body ? "POST" : "GET") =>
      fetch("http://127.0.0.1:"+server.address().port+"/api/lines/bots"+suffix,{ method,body:body ? JSON.stringify(body) : undefined });
    const close = () => { api.close?.(); server.close(); server.closeAllConnections(); };
    return { req,close };
  };

  const s1 = await startServer();
  t.after(() => s1.close());

  const bad = await s1.req("/p-a/pending",{ key:"a/missing/q:x",kind:"dismiss",rev:"r1",work:"work-1" });
  assert.equal(bad.status,404);
  assert.equal((await bad.json()).code,"NOT_PENDING");

  const ok = await s1.req("/p-a/pending",{ key:"a/t1/q:__waiting__",kind:"dismiss",rev:"rev-1",work:"work-1" });
  assert.equal(ok.status,200);
  const okData = await ok.json();
  assert.equal(okData.ok,true);
  assert.equal(okData.partial,false);
  assert.deepEqual(okData.items,[]);
  assert.deepEqual(okData.dismissed,["a/t1/q:__waiting__"]);
  assert.equal(answerCalls,0);
  s1.close();

  // Restart createBots on the same directory -> dismissed item stays hidden.
  const s2 = await startServer();
  t.after(() => s2.close());
  const listRes = await s2.req("/p-a/pending");
  assert.equal(listRes.status,200);
  const listData = await listRes.json();
  assert.deepEqual(listData.items,[]);
  assert.deepEqual(listData.dismissed,["a/t1/q:__waiting__"]);
  assert.equal(engineCreated,0);
});

test("GET/POST /api/lines/bots/:id/watches controls monitors with zero engine calls, enforces bot scope, pushes sync, and stops on archive/close", async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-http-watches-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  let engineCreated = 0, engineMonitors = null, syncPushes = 0, openFoldersCalls = 0;
  const line = { id:"t1",slug:"t1",code:"PE-2644",title:"Build monitor",status:"working",stations:[{ id:"work-1",kind:"work",state:"active" }] };
  const service = {
    foldersHeld:true,
    store:{ projects,directory,isDeleted:() => false },
    buildSingleLineFast:(p,ref) => p.id === "a" && (ref === "t1" || ref === "PE-2644") ? { line } : null,
    cachedStateAsync:async () => ({ state:{ lines:[line],backlog:[],landed:[] } }),
    heldWorks:() => [],
    parsedDocIfThere:() => null,
    notifyPerson() {},
    eventBus:{ publish() {},onLineChange:() => () => {} },
  };
  const api = createBots({
    directory,
    service,
    openFolders:async () => { openFoldersCalls++; service.foldersHeld = false; },
    cloudShare:{
      accountView:() => ({ plan:"Free" }),
      botOwner:() => "one",
      bots:async ({ bots }) => { syncPushes++; return { bots:bots.map(b => ({ profile:b.profile })) }; },
    },
    createBotEngine:deps => { engineCreated++; engineMonitors = deps.monitors; return { stop() {} }; },
    readJson:async req => { let body = ""; for await (const c of req) body += c; return JSON.parse(body || "{}"); },
    send:(res,status,data) => res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify(data)),
  });
  assert.ok(service.botMonitors);
  const server = http.createServer((req,res) => {
    const url = new URL(req.url,"http://localhost");
    api.route(req,res,url,url.pathname.split("/").slice(3)).catch(e => {
      res.writeHead(e.status || 500,{"content-type":"application/json"}).end(JSON.stringify({ code:e.code || "BOT_ERROR",error:e.message }));
    });
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { api.close?.(); server.close(); server.closeAllConnections(); });
  const req = (suffix,body,method = body ? "POST" : "GET") =>
    fetch("http://127.0.0.1:"+server.address().port+"/api/lines/bots"+suffix,{ method,body:body !== undefined ? JSON.stringify(body) : undefined });

  const customBot = (await (await req("",{ name:"PenEcho2",scope:{ kind:"all" } })).json()).bot;
  await req("/"+customBot.id,{ sync:true },"PATCH");
  const { watch,card } = await service.botMonitors.create(api.store.get(customBot.id),{ lines:["PE-2644"],minutes:2,lang:"zh" },{ projects });
  assert.equal(openFoldersCalls,1);
  const cardMsg = api.store.append(customBot.id,{ role:"bot",text:"",card });
  service.botMonitors.bindCardMessage(watch.id,cardMsg.id);

  // GET /watches lists active watches for customBot, empty for p-a, 404 for unknown bot.
  const listRes = await req("/"+customBot.id+"/watches");
  assert.equal(listRes.status,200);
  assert.deepEqual((await listRes.json()).watches.map(w => w.id),[watch.id]);
  assert.deepEqual((await (await req("/p-a/watches")).json()).watches,[]);
  assert.equal((await req("/missing/watches")).status,404);

  // Validation 400 & cross-bot 404
  const badDo = await req("/"+customBot.id+"/watches",{ do:"bogus",watchId:watch.id });
  assert.equal(badDo.status,400);
  assert.equal((await badDo.json()).code,"BOT_INVALID_ARGS");
  const missingId = await req("/"+customBot.id+"/watches",{ do:"off" });
  assert.equal(missingId.status,400);
  assert.equal((await missingId.json()).code,"BOT_INVALID_ARGS");
  const crossBot = await req("/p-a/watches",{ do:"off",watchId:watch.id });
  assert.equal(crossBot.status,404);
  assert.equal((await crossBot.json()).code,"BOT_NOT_FOUND");

  // POST report / off / on with sync push and zero engine calls
  const pushesBefore = syncPushes;
  const repRes = await req("/"+customBot.id+"/watches",{ do:"report",watchId:watch.id });
  assert.equal(repRes.status,200);
  const repData = await repRes.json();
  assert.equal(repData.ok,true);
  assert.equal(repData.watch.id,watch.id);
  assert.match(repData.message.text,/PE-2644/);

  const offRes = await req("/"+customBot.id+"/watches",{ do:"off",watchId:watch.id });
  assert.equal(offRes.status,200);
  const offData = await offRes.json();
  assert.equal(offData.ok,true);
  assert.equal(offData.watch.state,"paused");
  assert.equal(offData.card.state,"paused");
  assert.equal(service.botMonitors.activeTimerCount(),0);

  const onRes = await req("/"+customBot.id+"/watches",{ do:"on",watchId:watch.id });
  assert.equal(onRes.status,200);
  const onData = await onRes.json();
  assert.equal(onData.ok,true);
  assert.equal(onData.watch.state,"active");
  assert.equal(onData.card.state,"active");
  assert.equal(service.botMonitors.activeTimerCount(),1);
  assert.ok(syncPushes > pushesBefore);
  assert.equal(engineCreated,0);

  // Engine deps receive the exact same monitors instance when started.
  await req("/p-a/stop",{});
  assert.equal(engineMonitors,service.botMonitors);

  // Archiving the Bot stops all of its watches and clears timers.
  const archRes = await req("/"+customBot.id,undefined,"DELETE");
  assert.equal(archRes.status,200);
  assert.equal(service.botMonitors.get(watch.id).state,"off");
  assert.equal(service.botMonitors.activeTimerCount(),0);

  // close() cleanly shuts down monitors even when another watch is active.
  const { watch:w2 } = await service.botMonitors.create(api.store.get("p-a"),{ lines:["PE-2644"],minutes:2 },{ projects });
  assert.equal(service.botMonitors.activeTimerCount(),1);
  assert.equal(w2.state,"active");
  api.close();
  assert.equal(service.botMonitors.activeTimerCount(),0);
});
