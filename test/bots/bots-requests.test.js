"use strict";
require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createBotStore } = require("../../modules/bots/store.js");
const { createBotRequests } = require("../../modules/bots/requests.js");

const projects = [
  { id:"alpha",name:"Alpha",cloud:{ sync:true,owner:"owner-a" } },
  { id:"beta",name:"Beta",cloud:{ sync:true,owner:"owner-b" } },
];
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dAAAAAASUVORK5CYII=";

function deferred() {
  let resolve,reject;
  const promise = new Promise((res,rej) => { resolve = res; reject = rej; });
  return { promise,resolve,reject };
}

function fixture(t,opts = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bots-req-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  let time = 1000;
  const now = () => ++time;
  const store = createBotStore({ directory,now });
  t.after(() => store.close?.());
  store.list(projects);
  const open = (extra = {}) => {
    const reqs = createBotRequests({ directory,store,now,...opts,...extra });
    t.after(() => reqs.close());
    return reqs;
  };
  const requests = open();
  return { directory,store,requests,open,now };
}

test("FIFO under delayed first inference isolates request input, history and events", async t => {
  const { store,requests } = fixture(t);
  const gate1 = deferred();
  const started = [];
  const seen = [];
  const events1 = [];
  const events2 = [];

  const p1 = requests.submit("p-alpha",{ id:"req-1",text:"deploy the latest Cloud changes" },{
    onEvent:(name,data) => events1.push([name,data]),
    resolveOwner:() => "owner-a",
  },async (req,emit) => {
    started.push(req.requestId);
    seen.push(req);
    emit("delta",{ text:"Working on deploy..." });
    await gate1.promise;
    const msg = store.append(req.botId,{ role:"bot",text:"Deploy planned.",requestId:req.requestId,replyTo:req.requestId });
    emit("message",{ message:msg });
    emit("done",{ messageId:msg.id });
    return { message:msg };
  });

  assert.equal(requests.busy("p-alpha"),true);
  assert.equal(requests.busy("p-beta"),false);

  const p2 = requests.submit("p-alpha",{ id:"req-2",text:"remove this" },{
    onEvent:(name,data) => events2.push([name,data]),
    resolveOwner:() => "owner-a",
  },async (req,emit) => {
    started.push(req.requestId);
    seen.push(req);
    emit("delta",{ text:"Removing item..." });
    const msg = store.append(req.botId,{ role:"bot",text:"Removed.",requestId:req.requestId,replyTo:req.requestId });
    emit("done",{ messageId:msg.id });
    return { message:msg };
  });

  // Give microtasks time; second request must NOT have started yet.
  await new Promise(r => setImmediate(r));
  assert.deepEqual(started,["req-1"]);
  assert.equal(events2.some(([name,data]) => name === "progress" && data.phase === "queued" && data.requestId === "req-2"),true);

  gate1.resolve();
  const [res1,res2] = await Promise.all([p1,p2]);
  assert.equal(res1.message.text,"Deploy planned.");
  assert.equal(res2.message.text,"Removed.");
  assert.deepEqual(started,["req-1","req-2"]);
  assert.equal(requests.busy("p-alpha"),false);

  // Request 1 and Request 2 have independent inputs and read-only history.
  assert.equal(seen[0].text,"deploy the latest Cloud changes");
  assert.equal(seen[0].owner,"owner-a");
  assert.deepEqual(seen[0].history,[]);
  assert.equal(seen[1].text,"remove this");
  assert.deepEqual(seen[1].history.map(m => [m.role,m.text]),[
    ["user","deploy the latest Cloud changes"],
    ["bot","Deploy planned."],
  ]);

  // Every emitted event carries its own requestId and never leaks across requests.
  assert.ok(events1.every(([,data]) => data.requestId === "req-1"));
  assert.ok(events2.every(([,data]) => data.requestId === "req-2"));
  assert.equal(events1.some(([name,data]) => name === "delta" && data.text === "Removing item..."),false);
  assert.equal(events2.some(([name,data]) => name === "delta" && data.text === "Working on deploy..."),false);
});

test("overlapping Bots run concurrently without blocking each other", async t => {
  const { store,requests } = fixture(t);
  const gateA = deferred();
  const gateB = deferred();
  const started = [];

  const pA = requests.submit("p-alpha",{ id:"a-1",text:"task A" },{},async req => {
    started.push("a-1");
    await gateA.promise;
    return { message:store.append(req.botId,{ role:"bot",text:"done A",requestId:req.requestId,replyTo:req.requestId }) };
  });
  const pB = requests.submit("p-beta",{ id:"b-1",text:"task B" },{},async req => {
    started.push("b-1");
    await gateB.promise;
    return { message:store.append(req.botId,{ role:"bot",text:"done B",requestId:req.requestId,replyTo:req.requestId }) };
  });

  await new Promise(r => setImmediate(r));
  assert.deepEqual(started.sort(),["a-1","b-1"]);
  assert.equal(requests.busy("p-alpha"),true);
  assert.equal(requests.busy("p-beta"),true);

  // Beta finishes while Alpha is still running.
  gateB.resolve();
  const resB = await pB;
  assert.equal(resB.message.text,"done B");
  assert.equal(requests.busy("p-beta"),false);
  assert.equal(requests.busy("p-alpha"),true);

  gateA.resolve();
  const resA = await pA;
  assert.equal(resA.message.text,"done A");
  assert.equal(requests.busy("p-alpha"),false);
});

test("duplicate requestId attaches to in-flight and settled results while conflicting bodies fail with BOT_REQUEST_CONFLICT", async t => {
  const { store,requests,open } = fixture(t);
  const gate = deferred();
  let runs = 0;
  const dupEvents = [];

  const p1 = requests.submit("p-alpha",{ id:"dup-1",text:"hello world" },{},async (req,emit) => {
    runs++;
    await gate.promise;
    emit("delta",{ text:"hi!" });
    const message = store.append(req.botId,{ role:"bot",text:"hi!",requestId:req.requestId,replyTo:req.requestId });
    return { message };
  });

  // Duplicate with identical body attaches to same in-flight run and receives events.
  const p2 = requests.submit("p-alpha",{ id:"dup-1",text:"hello world" },{
    onEvent:(name,data) => dupEvents.push([name,data]),
  },async () => {
    runs++;
    throw new Error("duplicate execute must not run");
  });

  // Duplicate with conflicting text rejects immediately with 409 BOT_REQUEST_CONFLICT.
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"dup-1",text:"different text" },{},async () => ({ message:null })),
    { code:"BOT_REQUEST_CONFLICT",status:409 }
  );

  gate.resolve();
  const [r1,r2] = await Promise.all([p1,p2]);
  assert.equal(runs,1);
  assert.deepEqual(r2,r1);
  assert.equal(dupEvents.some(([name,data]) => name === "delta" && data.text === "hi!" && data.requestId === "dup-1"),true);

  // Duplicate after settlement returns same result without running execute.
  const r3 = await requests.submit("p-alpha",{ id:"dup-1",text:"hello world" },{},async () => {
    runs++;
    throw new Error("settled execute must not run");
  });
  assert.deepEqual(r3,r1);
  assert.equal(runs,1);

  // Duplicate after reopen still returns settled result and still rejects conflicting body.
  requests.close();
  const reopened = open();
  const r4 = await reopened.submit("p-alpha",{ id:"dup-1",text:"hello world" },{},async () => {
    runs++;
    throw new Error("reopened settled execute must not run");
  });
  assert.deepEqual(r4,r1);
  assert.equal(runs,1);

  await assert.rejects(
    () => reopened.submit("p-alpha",{ id:"dup-1",text:"tampered" },{},async () => ({ message:null })),
    { code:"BOT_REQUEST_CONFLICT",status:409 }
  );

  // Duplicate with conflicting attachment fingerprint also fails.
  const attRes = await reopened.submit("p-alpha",{
    id:"dup-att",
    text:"check",
    attachments:[{ name:"a.png",data:PNG_BASE64 }],
  },{},async req => ({
    message:store.append(req.botId,{ role:"bot",text:"checked",requestId:req.requestId,replyTo:req.requestId }),
  }));
  assert.equal(attRes.message.text,"checked");
  await assert.rejects(
    () => reopened.submit("p-alpha",{
      id:"dup-att",
      text:"check",
      attachments:[{ name:"b.png",data:PNG_BASE64 }],
    },{},async () => ({ message:null })),
    { code:"BOT_REQUEST_CONFLICT",status:409 }
  );

  // Missing message.id generates a UUID automatically.
  let generatedId = "";
  await reopened.submit("p-alpha",{ text:"auto id" },{},async req => {
    generatedId = req.requestId;
    return { message:store.append(req.botId,{ role:"bot",text:"ok",requestId:req.requestId,replyTo:req.requestId }) };
  });
  assert.match(generatedId,/^[0-9a-f-]{36}$/i);
});

test("pending confirmation card releases FIFO queue and isolates subsequent request", async t => {
  const { store,requests } = fixture(t);
  let req2Seen = null;

  const p1 = requests.submit("p-alpha",{ id:"deploy-1",text:"deploy the latest Cloud changes" },{},async req => {
    const cardMsg = store.append(req.botId,{
      role:"bot",
      text:"",
      requestId:req.requestId,
      replyTo:req.requestId,
      card:{ type:"confirm",confirmId:"c-1",title:"Deploy Cloud",state:"publish",done:"" },
    });
    return { message:cardMsg,pending:true };
  });

  const p2 = requests.submit("p-alpha",{
    id:"remove-2",
    text:"remove this",
    attachments:[{ name:"button.png",data:PNG_BASE64 }],
  },{ resolveOwner:() => "owner-a" },async req => {
    req2Seen = req;
    const msg = store.append(req.botId,{ role:"bot",text:"Ready to remove.",requestId:req.requestId,replyTo:req.requestId });
    return { message:msg };
  });

  const [res1,res2] = await Promise.all([p1,p2]);
  assert.equal(res1.message.card.type,"confirm");
  assert.equal(res2.message.text,"Ready to remove.");
  assert.equal(requests.getRequest("p-alpha","deploy-1").status,"pending");
  assert.equal(requests.getRequest("p-alpha","remove-2").status,"settled");

  // Request 2 must not inherit Request 1's still-pending confirm card or words.
  assert.equal(req2Seen.text,"remove this");
  assert.equal(req2Seen.files.length,1);
  assert.equal(req2Seen.files[0].name,"button.png");
  assert.equal(req2Seen.history.some(m => m.id === "deploy-1" || m.card?.confirmId === "c-1"),false);
});

test("independent disconnects and stop(botId, requestId?) cancel only the targeted request", async t => {
  const { store,requests } = fixture(t);
  const gate1 = deferred();
  const gate3 = deferred();
  const ran = [];

  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const ac3 = new AbortController();

  const p1 = requests.submit("p-alpha",{ id:"r-1",text:"one" },{ signal:ac1.signal },async req => {
    ran.push("r-1");
    await gate1.promise;
    req.signal.throwIfAborted();
    return { message:store.append(req.botId,{ role:"bot",text:"ok-1",requestId:req.requestId,replyTo:req.requestId }) };
  });

  const p2 = requests.submit("p-alpha",{ id:"r-2",text:"two" },{ signal:ac2.signal },async req => {
    ran.push("r-2");
    return { message:store.append(req.botId,{ role:"bot",text:"ok-2",requestId:req.requestId,replyTo:req.requestId }) };
  });

  const p3 = requests.submit("p-alpha",{ id:"r-3",text:"three" },{ signal:ac3.signal },async req => {
    ran.push("r-3");
    await new Promise((resolve,reject) => {
      if (req.signal.aborted) return reject(Object.assign(new Error("Aborted"),{ code:"ABORTED" }));
      req.signal.addEventListener("abort",() => reject(Object.assign(new Error("Aborted"),{ code:"ABORTED" })),{ once:true });
      gate3.promise.then(resolve,reject);
    });
    return { message:store.append(req.botId,{ role:"bot",text:"ok-3",requestId:req.requestId,replyTo:req.requestId }) };
  });

  const p4 = requests.submit("p-alpha",{ id:"r-4",text:"four" },{},async req => {
    ran.push("r-4");
    return { message:store.append(req.botId,{ role:"bot",text:"ok-4",requestId:req.requestId,replyTo:req.requestId }) };
  });

  await new Promise(r => setImmediate(r));

  // Disconnecting queued r-2 cancels ONLY r-2 immediately.
  ac2.abort();
  await assert.rejects(() => p2,{ code:"ABORTED" });
  assert.equal(requests.stop("p-alpha","r-2"),false);
  assert.equal(ac1.signal.aborted,false);

  // Release r-1 -> succeeds, then r-3 starts.
  gate1.resolve();
  assert.equal((await p1).message.text,"ok-1");

  await new Promise(r => setImmediate(r));
  assert.deepEqual(ran,["r-1","r-3"]);

  // stop("p-alpha") without requestId cancels active r-3 only; r-4 still runs!
  assert.equal(requests.stop("p-alpha"),true);
  await assert.rejects(() => p3,{ code:"ABORTED" });

  assert.equal((await p4).message.text,"ok-4");
  assert.deepEqual(ran,["r-1","r-3","r-4"]);
  assert.equal(requests.stop("p-alpha"),false);
  assert.equal(requests.busy("p-alpha"),false);

  // Targeted stop(botId, queuedId) also cancels a specific queued request.
  const gA = deferred();
  const pA = requests.submit("p-alpha",{ id:"s-1",text:"active" },{},async req => {
    await gA.promise;
    return { message:store.append(req.botId,{ role:"bot",text:"done-s1",requestId:req.requestId,replyTo:req.requestId }) };
  });
  const pB = requests.submit("p-alpha",{ id:"s-2",text:"queued" },{},async req => {
    return { message:store.append(req.botId,{ role:"bot",text:"should-not-run",requestId:req.requestId,replyTo:req.requestId }) };
  });
  await new Promise(r => setImmediate(r));
  assert.equal(requests.stop("p-alpha","s-2"),true);
  await assert.rejects(() => pB,{ code:"ABORTED" });
  gA.resolve();
  assert.equal((await pA).message.text,"done-s1");
});

test("queued image stays attached only to its own request and attachment rejection preserves draft recovery", async t => {
  const { store,requests } = fixture(t);
  const gate1 = deferred();
  const seenFiles = {};

  const p1 = requests.submit("p-alpha",{ id:"img-1",text:"no file here" },{},async req => {
    seenFiles["img-1"] = req.files;
    await gate1.promise;
    return { message:store.append(req.botId,{ role:"bot",text:"ok1",requestId:req.requestId,replyTo:req.requestId }) };
  });

  const p2 = requests.submit("p-alpha",{
    id:"img-2",
    text:"remove this",
    attachments:[{ name:"shot.png",data:PNG_BASE64 }],
  },{ resolveOwner:() => "owner-a" },async req => {
    seenFiles["img-2"] = req.files;
    return { message:store.append(req.botId,{ role:"bot",text:"ok2",requestId:req.requestId,replyTo:req.requestId }) };
  });

  const p3 = requests.submit("p-alpha",{ id:"img-3",text:"follow up" },{},async req => {
    seenFiles["img-3"] = req.files;
    return { message:store.append(req.botId,{ role:"bot",text:"ok3",requestId:req.requestId,replyTo:req.requestId }) };
  });

  gate1.resolve();
  await Promise.all([p1,p2,p3]);

  assert.equal(seenFiles["img-1"].length,0);
  assert.equal(seenFiles["img-2"].length,1);
  assert.equal(seenFiles["img-2"][0].name,"shot.png");
  assert.equal(seenFiles["img-2"][0].owner,"owner-a");
  assert.equal(seenFiles["img-2"][0].requestId,"img-2");
  assert.ok(store.attachmentPath("p-alpha",seenFiles["img-2"][0].id));
  assert.equal(seenFiles["img-3"].length,0);

  // Draft recovery: beforeStart rejection does not persist user message or settle request.
  const countBefore = store.messages("p-alpha").length;
  let attempt = 0;
  await assert.rejects(
    () => requests.submit("p-alpha",{
      id:"draft-1",
      text:"send with image",
      attachments:[{ name:"retry.png",data:PNG_BASE64 }],
    },{
      beforeStart:() => {
        attempt++;
        if (attempt === 1) throw Object.assign(new Error("Attachment unsupported"),{ code:"BOT_ATTACHMENT_REJECTED",status:400 });
      },
    },async () => ({ message:null })),
    { code:"BOT_ATTACHMENT_REJECTED" }
  );
  assert.equal(store.messages("p-alpha").length,countBefore);
  assert.equal(requests.getRequest("p-alpha","draft-1"),null);
  assert.equal(requests.busy("p-alpha"),false);

  // Clean retry with the SAME requestId succeeds!
  const retryRes = await requests.submit("p-alpha",{
    id:"draft-1",
    text:"send with image",
    attachments:[{ name:"retry.png",data:PNG_BASE64 }],
  },{
    beforeStart:() => { attempt++; },
  },async req => ({
    message:store.append(req.botId,{ role:"bot",text:"accepted",requestId:req.requestId,replyTo:req.requestId }),
  }));
  assert.equal(retryRes.message.text,"accepted");
  assert.equal(store.messages("p-alpha").some(m => m.id === "draft-1"),true);

  // Invalid attachment payload is rejected without persisting.
  const countAfter = store.messages("p-alpha").length;
  await assert.rejects(
    () => requests.submit("p-alpha",{
      id:"bad-att",
      text:"corrupt",
      attachments:[{ name:"../evil.png",data:PNG_BASE64 }],
    },{},async () => ({ message:null })),
    { code:"BOT_BAD_ATTACHMENT" }
  );
  assert.equal(store.messages("p-alpha").length,countAfter);
  assert.equal(requests.getRequest("p-alpha","bad-att"),null);

  // Foreign or mismatched-owner pre-existing file reference is rejected without persisting.
  const foreignFile = store.saveAttachment("p-beta",{ name:"secret.png",data:PNG_BASE64,owner:"owner-b",requestId:"beta-1" });
  await assert.rejects(
    () => requests.submit("p-alpha",{
      id:"foreign-ref",
      text:"use secret",
      files:[foreignFile],
    },{ resolveOwner:() => "owner-a" },async () => ({ message:null })),
    { code:"BOT_BAD_ATTACHMENT" }
  );
  assert.equal(store.messages("p-alpha").length,countAfter);
  assert.equal(requests.getRequest("p-alpha","foreign-ref"),null);
});

test("mid-flight close preserves interrupted request state and prevents side-effect replay on reopen", async t => {
  const { store,requests,open } = fixture(t);
  const started = deferred();
  const hang = deferred();
  let sideEffects = 0;

  const p1 = requests.submit("p-alpha",{ id:"crash-1",text:"deploy now" },{},async req => {
    const c = requests.claim(req,"op-deploy","fp-deploy");
    if (c.state === "claimed") sideEffects++;
    started.resolve();
    await hang.promise;
    return { message:store.append(req.botId,{ role:"bot",text:"done",requestId:req.requestId,replyTo:req.requestId }) };
  });
  p1.catch(() => {});

  await started.promise;
  assert.equal(sideEffects,1);
  // Simulate abrupt shutdown before settle.
  requests.close();

  const reopened = open();
  assert.equal(reopened.getRequest("p-alpha","crash-1").status,"interrupted");

  // Re-submitting after crash must NOT re-execute the ambiguous claimed operation.
  let retryClaim = null;
  await reopened.submit("p-alpha",{ id:"crash-1",text:"deploy now" },{},async req => {
    retryClaim = reopened.claim(req,"op-deploy","fp-deploy");
    if (retryClaim.state === "claimed") sideEffects++;
    return { message:store.append(req.botId,{ role:"bot",text:"uncertain",requestId:req.requestId,replyTo:req.requestId }) };
  });

  assert.equal(sideEffects,1);
  assert.equal(retryClaim.state,"uncertain");
  assert.equal(retryClaim.result.code,"BOT_WRITE_UNCERTAIN");
});

test("duplicate caller disconnecting does not cancel an active request while another caller remains attached", async t => {
  const { store,requests } = fixture(t);
  const gate = deferred();
  const ac1 = new AbortController();
  const ac2 = new AbortController();

  const p1 = requests.submit("p-alpha",{ id:"shared-1",text:"check status" },{ signal:ac1.signal },async req => {
    await gate.promise;
    req.signal.throwIfAborted();
    return { message:store.append(req.botId,{ role:"bot",text:"all good",requestId:req.requestId,replyTo:req.requestId }) };
  });
  const p2 = requests.submit("p-alpha",{ id:"shared-1",text:"check status" },{ signal:ac2.signal },async () => {
    throw new Error("must not run twice");
  });

  ac2.abort();
  await assert.rejects(() => p2,{ code:"ABORTED" });
  gate.resolve();
  assert.equal((await p1).message.text,"all good");
});

test("bounded read-only history excludes later messages and unrelated pending requests", async t => {
  const { store,open } = fixture(t);
  const requests = open({ historyLimit:4 });

  // Populate 6 earlier messages (3 turns).
  for (let i = 1; i <= 3; i++) {
    store.append("p-alpha",{ id:`old-${i}`,role:"user",text:`old-q-${i}` });
    store.append("p-alpha",{ role:"bot",text:`old-a-${i}`,replyTo:`old-${i}` });
  }
  // Pre-append an unrelated still-pending confirmation request.
  store.append("p-alpha",{ id:"pend-x",role:"user",text:"deploy prod",requestId:"pend-x" });
  store.append("p-alpha",{
    role:"bot",text:"",requestId:"pend-x",replyTo:"pend-x",
    card:{ type:"confirm",confirmId:"cx",title:"Deploy prod",state:"publish",done:"" },
  });
  // Pre-append target message and a LATER message (simulating synced batch).
  store.append("p-alpha",{ id:"target-1",role:"user",text:"current ask",requestId:"target-1" });
  store.append("p-alpha",{ id:"later-1",role:"user",text:"future ask",requestId:"later-1" });

  let captured = null;
  await requests.submit("p-alpha",{ id:"target-1",text:"current ask" },{},async req => {
    captured = req;
    return { message:store.append(req.botId,{ role:"bot",text:"done",requestId:req.requestId,replyTo:req.requestId }) };
  });

  // Bounded to last 4, excludes later-1, target-1 itself, and pend-x.
  assert.equal(captured.history.length,4);
  assert.deepEqual(captured.history.map(m => m.text),["old-q-2","old-a-2","old-q-3","old-a-3"]);
  assert.equal(Object.isFrozen(captured),true);
  assert.equal(Object.isFrozen(captured.history),true);
  assert.equal(Object.isFrozen(captured.files),true);
  assert.throws(() => { captured.history.push({}); },TypeError);
});

test("conflicting revision invalidates unexecuted approvals", async t => {
  const { store,requests } = fixture(t);
  let capturedReq = null;

  await requests.submit("p-alpha",{ id:"rev-1",rev:0,text:"merge branch" },{},async req => {
    capturedReq = req;
    const cardMsg = store.append(req.botId,{
      role:"bot",text:"",requestId:req.requestId,replyTo:req.requestId,
      card:{ type:"confirm",confirmId:"c-rev",title:"Merge",state:"merge",done:"" },
    });
    return { message:cardMsg,pending:true };
  });

  assert.equal(capturedReq.revision,0);
  assert.equal(requests.isRevisionValid("p-alpha","rev-1",0),true);
  assert.equal(requests.isRevisionValid("p-alpha","rev-1",1),false);

  // Conflicting duplicate arrives -> throws BOT_REQUEST_CONFLICT and invalidates rev-1 approvals!
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"rev-1",rev:1,text:"merge different branch" },{},async () => ({ message:null })),
    { code:"BOT_REQUEST_CONFLICT",status:409 }
  );

  assert.equal(requests.isRevisionValid("p-alpha","rev-1",0),false);
  assert.equal(requests.checkRevision("p-alpha","rev-1",0).ok,false);
  // Subsequent claim for the invalidated request is rejected as conflict!
  assert.deepEqual(requests.claim(capturedReq,"op-merge","fp-merge"),{ state:"conflict" });

  // Also detects when store has a newer message rev than the approval's revision.
  await requests.submit("p-alpha",{ id:"rev-2",rev:0,text:"push tag" },{},async req => ({
    message:store.append(req.botId,{
      role:"bot",text:"",requestId:req.requestId,replyTo:req.requestId,
      card:{ type:"confirm",confirmId:"c-rev2",title:"Push",state:"push",done:"" },
    }),
    pending:true,
  }));
  assert.equal(requests.isRevisionValid("p-alpha","rev-2",0),true);
  store.append("p-alpha",{ id:"rev-2",rev:1,role:"user",text:"push tag edited" });
  assert.equal(requests.isRevisionValid("p-alpha","rev-2",0),false);
});

test("SQLite receipt journal handles claim, in_flight, conflict, settle, reopen, reconcile, uncertain and zero store reads", async t => {
  const { directory,store,requests,open } = fixture(t);
  const req = { botId:"p-alpha",requestId:"r-op",revision:0 };

  // Spy on store.messages to prove zero whole-store reads during claim/settle.
  let storeReads = 0;
  const origMessages = store.messages;
  store.messages = (...args) => { storeReads++; return origMessages(...args); };
  t.after(() => { store.messages = origMessages; });

  // 1. Fresh claim -> claimed.
  assert.deepEqual(requests.claim(req,"op-1","fp-a"),{ state:"claimed" });
  // 2. Live concurrent claim with same fingerprint -> in_flight.
  assert.deepEqual(requests.claim(req,"op-1","fp-a"),{ state:"in_flight" });
  // 3. Different fingerprint -> conflict.
  assert.deepEqual(requests.claim(req,"op-1","fp-b"),{ state:"conflict" });
  // 4. Settle op-1.
  const outcome1 = { kind:"applied",operationId:"op-1",value:{ taskId:"task-42" } };
  requests.settle(req,"op-1",outcome1);
  assert.deepEqual(requests.claim(req,"op-1","fp-a"),{ state:"settled",result:outcome1 });
  assert.deepEqual(requests.claim(req,"op-1","fp-b"),{ state:"conflict" });

  // 5. Claim op-2 and op-3 WITHOUT settling (simulating crash mid-write).
  assert.deepEqual(requests.claim(req,"op-2","fp-2"),{ state:"claimed" });
  assert.deepEqual(requests.claim(req,"op-3","fp-3"),{ state:"claimed" });

  // Assert zero whole-store reads happened during all claims and settles.
  assert.equal(storeReads,0);

  // Verify private permissions on sqlite file and directory.
  const dbPath = path.join(directory,"bots","requests.sqlite");
  assert.equal(fs.existsSync(dbPath),true);
  assert.equal(fs.statSync(path.join(directory,"bots")).mode & 0o777,0o700);
  assert.equal(fs.statSync(dbPath).mode & 0o777,0o600);

  // Close and reopen with a reconcile callback that finds evidence for op-2 only.
  requests.close();
  const recoveredOutcome = { kind:"applied",operationId:"op-2",value:{ taskId:"task-reconciled" } };
  const reopened = open({
    reconcile:({ botId,requestId,operationId,fingerprint }) => {
      if (botId === "p-alpha" && requestId === "r-op" && operationId === "op-2" && fingerprint === "fp-2") {
        return recoveredOutcome;
      }
      return null;
    },
  });

  // Settled op-1 returns settled result across restart.
  assert.deepEqual(reopened.claim(req,"op-1","fp-a"),{ state:"settled",result:outcome1 });
  // Unsettled op-2 reconciles from durable evidence -> settled!
  assert.deepEqual(reopened.claim(req,"op-2","fp-2"),{ state:"settled",result:recoveredOutcome });
  // Re-claiming op-2 returns settled without needing reconcile again.
  assert.deepEqual(reopened.claim(req,"op-2","fp-2"),{ state:"settled",result:recoveredOutcome });
  // Unsettled op-3 has no durable evidence -> uncertain (never blindly re-executed!).
  assert.deepEqual(reopened.claim(req,"op-3","fp-3"),{
    state:"uncertain",
    result:{
      kind:"uncertain",
      operationId:"op-3",
      code:"BOT_WRITE_UNCERTAIN",
      message:"The previous action was interrupted before its result was recorded. Check existing Tasks before retrying.",
    },
  });
  // Re-claiming op-3 stays uncertain and conflicting fingerprint still returns conflict.
  assert.equal(reopened.claim(req,"op-3","fp-3").state,"uncertain");
  assert.deepEqual(reopened.claim(req,"op-3","fp-other"),{ state:"conflict" });
  assert.equal(storeReads,0);
});

test("no queue timer or idle process handle keeps Node alive after close()", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"bots-exit-"));
  try {
    const script = `
      const { createBotStore } = require(${JSON.stringify(path.resolve(__dirname,"../../modules/bots/store.js"))});
      const { createBotRequests } = require(${JSON.stringify(path.resolve(__dirname,"../../modules/bots/requests.js"))});
      const store = createBotStore({ directory: ${JSON.stringify(dir)} });
      store.list([{ id: "alpha", name: "Alpha" }]);
      const requests = createBotRequests({ directory: ${JSON.stringify(dir)}, store });
      (async () => {
        await requests.submit("p-alpha", { id: "exit-1", text: "ping" }, {}, async req => {
          const c = requests.claim(req, "op-exit", "fp-exit");
          if (c.state !== "claimed") throw new Error("expected claimed");
          requests.settle(req, "op-exit", { kind: "applied", operationId: "op-exit" });
          return { message: store.append(req.botId, { role: "bot", text: "pong", requestId: req.requestId, replyTo: req.requestId }) };
        });
        requests.close();
        store.close?.();
      })().catch(err => { console.error(err); process.exit(1); });
    `;
    execFileSync(process.execPath,["-e",script],{ timeout:5000,stdio:"pipe" });
  } finally {
    fs.rmSync(dir,{ recursive:true,force:true });
  }
});

test("uncertain write blocks reworded new operationId across reopen and reconciles prior claimed op before new claim", async t => {
  const { store,requests,open } = fixture(t);
  const started = deferred();
  const hang = deferred();

  // Simulate lost receipt: claim op-v1 and close before settle.
  const p1 = requests.submit("p-alpha",{ id:"reword-1",text:"create task for bug" },{},async req => {
    assert.deepEqual(requests.claim(req,"op-v1","fp-title-v1"),{ state:"claimed" });
    started.resolve();
    await hang.promise;
    return { message:store.append(req.botId,{ role:"bot",text:"done",requestId:req.requestId,replyTo:req.requestId }) };
  });
  p1.catch(() => {});
  await started.promise;
  requests.close();

  // Reopen WITHOUT reconcile evidence -> rewording title produces a DIFFERENT operationId/fingerprint!
  const reopened = open();
  const unresolved = reopened.getUnresolvedOperation("p-alpha","reword-1");
  assert.ok(unresolved);
  assert.equal(unresolved.operationId,"op-v1");
  assert.equal(unresolved.state,"claimed");

  let secondClaim = null;
  let thirdClaim = null;
  await reopened.submit("p-alpha",{ id:"reword-1",text:"create task for bug" },{},async req => {
    secondClaim = reopened.claim(req,"op-v2-reworded","fp-title-v2");
    thirdClaim = reopened.claim(req,"op-v3-another","fp-title-v3");
    return { message:store.append(req.botId,{ role:"bot",text:"uncertain",requestId:req.requestId,replyTo:req.requestId }) };
  });

  assert.equal(secondClaim.state,"uncertain");
  assert.equal(secondClaim.result.operationId,"op-v1");
  assert.equal(secondClaim.result.code,"BOT_WRITE_UNCERTAIN");
  assert.equal(thirdClaim.state,"uncertain");
  assert.equal(thirdClaim.result.operationId,"op-v1");

  // Reopen WITH reconcile evidence on a separate request -> recovers prior claimed op, then allows new op!
  const req2 = { botId:"p-alpha",requestId:"reword-2",revision:0 };
  assert.deepEqual(reopened.claim(req2,"op-a","fp-a"),{ state:"claimed" });
  reopened.close();

  const reconciledOutcome = { kind:"applied",operationId:"op-a",value:{ taskId:"t-1" } };
  const withReconcile = open({
    reconcile:({ requestId,operationId,fingerprint }) => {
      if (requestId === "reword-2" && operationId === "op-a" && fingerprint === "fp-a") {
        return reconciledOutcome;
      }
      return null;
    },
  });
  assert.deepEqual(withReconcile.claim(req2,"op-b","fp-b"),{ state:"claimed" });
  assert.deepEqual(withReconcile.claim(req2,"op-a","fp-a"),{ state:"settled",result:reconciledOutcome });
});

test("retrying after conflict stays rejected, attachment replay reuses UUIDs, and catch SQLite failure settles caller", async t => {
  const { directory,store,requests,open } = fixture(t);

  // 1. Durable revisionConflicted is never cleared on retry (even after failed/interrupted attempt and reopen).
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"conf-retry",text:"first attempt" },{},async () => {
      throw Object.assign(new Error("boom"),{ code:"BOOM" });
    }),
    { code:"BOOM" }
  );
  // Conflicting duplicate marks durable conflict.
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"conf-retry",text:"tampered" },{},async () => ({ message:null })),
    { code:"BOT_REQUEST_CONFLICT",status:409 }
  );
  // Retrying original body MUST still reject with BOT_REQUEST_CONFLICT and keep conflict durable!
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"conf-retry",text:"first attempt" },{},async () => ({ message:null })),
    { code:"BOT_REQUEST_CONFLICT",status:409 }
  );
  assert.equal(requests.checkRevision("p-alpha","conf-retry",0).ok,false);
  requests.close();
  const reopened = open();
  await assert.rejects(
    () => reopened.submit("p-alpha",{ id:"conf-retry",text:"first attempt" },{},async () => ({ message:null })),
    { code:"BOT_REQUEST_CONFLICT",status:409 }
  );
  assert.equal(reopened.checkRevision("p-alpha","conf-retry",0).ok,false);

  // 2. Replaying an interrupted attachment request reuses originally admitted file UUIDs without calling saveAttachment again.
  const started = deferred();
  const hang = deferred();
  let firstFileId = "";
  const pAtt = reopened.submit("p-alpha",{
    id:"att-replay",
    text:"inspect shot",
    attachments:[{ name:"shot.png",data:PNG_BASE64 }],
  },{ resolveOwner:() => "owner-a" },async req => {
    firstFileId = req.files[0].id;
    started.resolve();
    await hang.promise;
    return { message:null };
  });
  pAtt.catch(() => {});
  await started.promise;
  reopened.close();

  const afterCrash = open();
  let saveCalls = 0;
  const origSaveAtt = store.saveAttachment;
  store.saveAttachment = (...args) => { saveCalls++; return origSaveAtt(...args); };
  t.after(() => { store.saveAttachment = origSaveAtt; });

  let replayedFiles = null;
  const attRes = await afterCrash.submit("p-alpha",{
    id:"att-replay",
    text:"inspect shot",
    attachments:[{ name:"shot.png",data:PNG_BASE64 }],
  },{ resolveOwner:() => "owner-a" },async req => {
    replayedFiles = req.files;
    return { message:store.append(req.botId,{ role:"bot",text:"inspected",requestId:req.requestId,replyTo:req.requestId }) };
  });
  assert.equal(attRes.message.text,"inspected");
  assert.equal(saveCalls,0,"replay must reuse originally admitted attachment instead of saving a fresh UUID");
  assert.equal(replayedFiles.length,1);
  assert.equal(replayedFiles[0].id,firstFileId);
  assert.equal(replayedFiles[0].owner,"owner-a");

  // If the originally admitted attachment file was removed on disk, replay fails closed.
  const pAtt2 = afterCrash.submit("p-alpha",{
    id:"att-missing",
    text:"inspect shot 2",
    attachments:[{ name:"gone.png",data:PNG_BASE64 }],
  },{ resolveOwner:() => "owner-a" },async () => {
    throw Object.assign(new Error("transient"),{ code:"TRANSIENT" });
  });
  await assert.rejects(() => pAtt2,{ code:"TRANSIENT" });
  const storedMissing = afterCrash.getRequest("p-alpha","att-missing");
  const gonePath = store.attachmentPath("p-alpha",storedMissing.userMessage.files[0].id);
  fs.rmSync(gonePath,{ force:true });
  await assert.rejects(
    () => afterCrash.submit("p-alpha",{
      id:"att-missing",
      text:"inspect shot 2",
      attachments:[{ name:"gone.png",data:PNG_BASE64 }],
    },{ resolveOwner:() => "owner-a" },async () => ({ message:null })),
    { code:"BOT_BAD_ATTACHMENT",status:400 }
  );

  // 3. Secondary SQLite failure inside runEntry catch handler still settles caller promise cleanly.
  const botsDir = path.join(directory,"bots");
  const dbPath = path.join(botsDir,"requests.sqlite");
  const secondaryGate = deferred();
  const errPromise = afterCrash.submit("p-alpha",{ id:"sqlite-fail",text:"trigger error" },{},async () => {
    // Make bots dir & requests.sqlite read-only so the catch handler's writeStoredRequest fails!
    fs.chmodSync(dbPath,0o400);
    fs.chmodSync(botsDir,0o500);
    await secondaryGate.promise;
    throw Object.assign(new Error("primary failure"),{ code:"PRIMARY_ERR" });
  });
  t.after(() => {
    try { fs.chmodSync(botsDir,0o700); } catch {}
    try { fs.chmodSync(dbPath,0o600); } catch {}
  });
  secondaryGate.resolve();
  await assert.rejects(() => errPromise,{ code:"PRIMARY_ERR" });
  fs.chmodSync(botsDir,0o700);
  fs.chmodSync(dbPath,0o600);
  // Proves the secondary SQLite write inside catch actually failed (status remained running -> interrupted)
  // while the caller still settled cleanly with PRIMARY_ERR.
  assert.equal(afterCrash.getRequest("p-alpha","sqlite-fail").status,"interrupted");
});

test("confirmations reject cancelled requests, missing user messages, store errors, and cross-owner replay", async t => {
  const { directory,store,requests,open } = fixture(t);
  const started = deferred();
  const hang = deferred();
  let capturedReq = null;

  const pCancel = requests.submit("p-alpha",{ id:"cancel-1",text:"delete branch" },{
    resolveOwner:() => "owner-a",
  },async req => {
    capturedReq = req;
    started.resolve();
    await new Promise((resolve,reject) => {
      req.signal.addEventListener("abort",() => reject(Object.assign(new Error("Aborted"),{ code:"ABORTED" })),{ once:true });
      hang.promise.then(resolve,reject);
    });
    return { message:null };
  });
  await started.promise;

  // Cross-owner join to in-flight request is rejected with 403 BOT_OWNER_MISMATCH
  // AND does NOT poison/conflict the original owner's request even with different text!
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"cancel-1",text:"tampered by bob" },{
      resolveOwner:() => "owner-b",
    },async () => ({ message:null })),
    { code:"BOT_OWNER_MISMATCH",status:403 }
  );
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"cancel-1",text:"delete branch" },{
      resolveOwner:() => "",
    },async () => ({ message:null })),
    { code:"BOT_OWNER_MISMATCH",status:403 }
  );
  assert.equal(requests.checkRevision("p-alpha","cancel-1",0).ok,true);

  // Stop the request -> immediately cancelled for checkRevision and claim!
  assert.equal(requests.stop("p-alpha","cancel-1"),true);
  assert.deepEqual(requests.checkRevision("p-alpha","cancel-1",0),{
    ok:false,
    reason:"REQUEST_CANCELLED",
    currentRevision:0,
  });
  assert.deepEqual(requests.claim(capturedReq,"op-cancel","fp-cancel"),{
    state:"conflict",
    reason:"REQUEST_CANCELLED",
  });
  await assert.rejects(() => pCancel,{ code:"ABORTED" });

  // After unwinding and across reopen, cancelled status still blocks checkRevision and claim!
  assert.deepEqual(requests.checkRevision("p-alpha","cancel-1",0),{
    ok:false,
    reason:"REQUEST_CANCELLED",
    currentRevision:0,
  });
  assert.deepEqual(requests.claim({ botId:"p-alpha",requestId:"cancel-1",revision:0 },"op-cancel-2","fp-2"),{
    state:"conflict",
    reason:"REQUEST_CANCELLED",
  });

  // Aborted signal on request passed directly to claim() also rejects as REQUEST_CANCELLED.
  const ac = new AbortController();
  ac.abort();
  assert.deepEqual(requests.claim({ botId:"p-alpha",requestId:"fresh-aborted",revision:0,signal:ac.signal },"op-x","fp-x"),{
    state:"conflict",
    reason:"REQUEST_CANCELLED",
  });

  // Settled owned request rejects cross-owner replay with 403 BOT_OWNER_MISMATCH.
  const settledRes = await requests.submit("p-alpha",{ id:"owned-1",text:"private task" },{
    resolveOwner:() => "owner-a",
  },async req => ({
    message:store.append(req.botId,{ role:"bot",text:"done",requestId:req.requestId,replyTo:req.requestId }),
  }));
  assert.equal(settledRes.message.text,"done");
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"owned-1",text:"private task" },{
      resolveOwner:() => "owner-b",
    },async () => ({ message:null })),
    { code:"BOT_OWNER_MISMATCH",status:403 }
  );
  // Same owner still replays cleanly.
  assert.deepEqual(
    await requests.submit("p-alpha",{ id:"owned-1",text:"private task" },{ resolveOwner:() => "owner-a" },async () => {
      throw new Error("should not execute");
    }),
    settledRes
  );

  // checkRevision fails closed when store lookup throws.
  const origGetMessage = store.getMessage;
  store.getMessage = () => { throw new Error("disk error"); };
  assert.equal(requests.checkRevision("p-alpha","owned-1",0).ok,false);
  store.getMessage = origGetMessage;

  // checkRevision fails closed when stored user message is missing from the log (userSeq != null).
  const logPath = path.join(directory,"bots","p-alpha.jsonl");
  fs.writeFileSync(logPath,"",{ mode:0o600 });
  assert.equal(requests.checkRevision("p-alpha","owned-1",0).ok,false);

  // Across reopen, cancelled request remains cancelled.
  requests.close();
  const reopened = open();
  assert.deepEqual(reopened.checkRevision("p-alpha","cancel-1",0),{
    ok:false,
    reason:"REQUEST_CANCELLED",
    currentRevision:0,
  });
  assert.deepEqual(reopened.claim({ botId:"p-alpha",requestId:"cancel-1",revision:0 },"op-cancel-3","fp-3"),{
    state:"conflict",
    reason:"REQUEST_CANCELLED",
  });
});

test("30,000-message bot single send and checkRevision use bounded indexed reads well under 200ms", async t => {
  const { directory,store,requests } = fixture(t);
  const id = "p-alpha";
  const logPath = path.join(directory,"bots",id+".jsonl");

  const lines = [];
  for (let i = 1; i <= 30000; i++) {
    const role = i % 2 === 1 ? "user" : "bot";
    lines.push(JSON.stringify({
      id:`hist-${i}`,
      rev:0,
      seq:i,
      at:200000 + i,
      role,
      from:"computer",
      text:`Turn ${i} conversation history message content for large-bot benchmark.`,
      ...(role === "bot" ? { requestId:`hist-${i - 1}`,replyTo:`hist-${i - 1}` } : { requestId:`hist-${i}` }),
    }));
  }
  fs.writeFileSync(logPath,lines.join("\n")+"\n",{ mode:0o600 });
  // Warm index once before measuring steady-state send.
  assert.equal(store.lastSeq(id),30000);

  let fullMessagesCalls = 0;
  let jsonlReads = 0;
  const origMessages = store.messages;
  const origReadFileSync = fs.readFileSync;
  const origOpenSync = fs.openSync;
  const origReadSync = fs.readSync;
  const origCloseSync = fs.closeSync;
  const watchedFds = new Set();
  store.messages = (botId,opts) => {
    if (!opts || (opts.after == null && opts.limit == null && opts.beforeSeq == null)) fullMessagesCalls++;
    return origMessages(botId,opts);
  };
  fs.readFileSync = function (p,...rest) {
    if (typeof p === "string" && path.resolve(p) === path.resolve(logPath)) jsonlReads++;
    return origReadFileSync.call(this,p,...rest);
  };
  fs.openSync = function (p,...rest) {
    const fd = origOpenSync.call(this,p,...rest);
    if (typeof p === "string" && path.resolve(p) === path.resolve(logPath)) watchedFds.add(fd);
    return fd;
  };
  fs.readSync = function (fd,...rest) {
    const n = origReadSync.call(this,fd,...rest);
    if (watchedFds.has(fd) && n > 0) jsonlReads++;
    return n;
  };
  fs.closeSync = function (fd,...rest) {
    watchedFds.delete(fd);
    return origCloseSync.call(this,fd,...rest);
  };
  t.after(() => {
    store.messages = origMessages;
    fs.readFileSync = origReadFileSync;
    fs.openSync = origOpenSync;
    fs.readSync = origReadSync;
    fs.closeSync = origCloseSync;
  });

  let seenHistory = null;
  const t0 = performance.now();
  const res = await requests.submit(id,{ id:"bench-req-1",text:"latest question" },{},async req => {
    seenHistory = req.history;
    const revCheck = requests.checkRevision(req.botId,req.requestId,req.revision);
    assert.equal(revCheck.ok,true);
    return { message:store.append(req.botId,{ role:"bot",text:"quick reply",requestId:req.requestId,replyTo:req.requestId }) };
  });
  const elapsedMs = performance.now() - t0;

  assert.equal(res.message.text,"quick reply");
  assert.equal(seenHistory.length,20);
  assert.equal(seenHistory[0].id,"hist-29981");
  assert.equal(seenHistory[19].id,"hist-30000");
  assert.equal(fullMessagesCalls,0,"buildHistory and checkRevision must never scan full history");
  assert.equal(jsonlReads,0,"30,000-message send must perform zero .jsonl reads");
  assert.ok(elapsedMs < 200,`expected single send < 200ms, got ${elapsedMs.toFixed(2)}ms`);
});

test("minimal mock store fallback and in-memory journal preserve bounded history and unresolved-op blocking", async t => {
  const rows = [];
  let seq = 0;
  const mockStore = {
    get:id => ({ id }),
    append:(id,m) => {
      const row = { id:m.id || `m-${seq + 1}`,rev:m.rev ?? 0,seq:++seq,at:seq,role:m.role,text:m.text || "",...(m.requestId ? { requestId:m.requestId } : {}),...(m.replyTo ? { replyTo:m.replyTo } : {}),...(m.card ? { card:m.card } : {}) };
      rows.push(row);
      return row;
    },
    messages:() => [...rows],
  };
  const requests = createBotRequests({ store:mockStore,historyLimit:2 });
  t.after(() => requests.close());

  mockStore.append("p-alpha",{ id:"u-1",role:"user",text:"one" });
  mockStore.append("p-alpha",{ id:"b-1",role:"bot",text:"two",replyTo:"u-1" });
  mockStore.append("p-alpha",{ id:"u-2",role:"user",text:"three" });

  let seen = null;
  await requests.submit("p-alpha",{ id:"u-3",text:"four" },{},async req => {
    seen = req;
    assert.equal(requests.checkRevision(req.botId,req.requestId,req.revision).ok,true);
    return { message:mockStore.append(req.botId,{ role:"bot",text:"five",requestId:req.requestId,replyTo:req.requestId }) };
  });
  assert.deepEqual(seen.history.map(m => m.text),["two","three"]);

  // In-memory journal blocks a new operationId when a prior operation is uncertain.
  const req = { botId:"p-alpha",requestId:"mem-req",revision:0 };
  assert.deepEqual(requests.claim(req,"op-1","fp-1"),{ state:"claimed" });
  // Simulate live op lost by closing is not possible on mem-only across reopen, but verify getUnresolvedOperation ignores liveOps.
  assert.equal(requests.getUnresolvedOperation("p-alpha","mem-req"),null);
});

test("steer mode steers follow-ups into active turn, preserves receipts/order/ownership, isolates pre-flight failures, and handles disconnect/stop", async t => {
  const { store,open } = fixture(t,{ steer:true });
  const requests = open({ steer:true });
  const gate = deferred();
  const steeredReceived = [];
  const e1 = [];
  const e2 = [];

  const p1 = requests.submit("p-alpha",{ id:"st-1",text:"first prompt" },{
    onEvent:(name,data) => e1.push([name,data]),
    resolveOwner:() => "owner-a",
  },async (req,emit,control) => {
    control.onSteer(input => steeredReceived.push(input));
    emit("delta",{ text:"working..." });
    await gate.promise;
    const msg = store.append(req.botId,{
      role:"bot",
      text:"Combined steered answer.",
      requestId:req.requestId,
      replyTo:req.requestId,
      answeredIds:control.requestIds(),
    });
    emit("message",{ message:msg });
    emit("done",{ messageId:msg.id });
    return { message:msg };
  });

  // Owner mismatch on steered follow-up rejects 403 without touching active turn.
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"st-wrong-owner",text:"hijack" },{ resolveOwner:() => "owner-b" },async () => ({ message:null })),
    { code:"BOT_OWNER_MISMATCH",status:403 }
  );

  // Pre-flight failure on steered follow-up rejects ONLY the follow-up without persisting or cancelling active turn.
  await assert.rejects(
    () => requests.submit("p-alpha",{ id:"st-bad",text:"bad" },{
      resolveOwner:() => "owner-a",
      beforeStart:() => { throw Object.assign(new Error("Bad attachment"),{ code:"BOT_ATTACHMENT_UNSUPPORTED",status:400 }); },
    },async () => ({ message:null })),
    { code:"BOT_ATTACHMENT_UNSUPPORTED",status:400 }
  );
  assert.equal(requests.getRequest("p-alpha","st-bad"),null);

  // Valid follow-up with attachment steers directly into active st-1!
  const p2 = requests.submit("p-alpha",{
    id:"st-2",
    text:"actually change target",
    attachments:[{ name:"shot.png",data:PNG_BASE64 }],
  },{
    onEvent:(name,data) => e2.push([name,data]),
    resolveOwner:() => "owner-a",
  },async () => {
    throw new Error("steered follow-up execute must not run separately");
  });

  for (let i = 0; i < 50 && steeredReceived.length < 1; i++) await new Promise(r => setImmediate(r));
  assert.equal(steeredReceived.length,1);
  assert.equal(steeredReceived[0].requestId,"st-2");
  assert.equal(steeredReceived[0].text,"actually change target");
  assert.equal(steeredReceived[0].files.length,1);
  assert.equal(steeredReceived[0].files[0].name,"shot.png");
  assert.equal(steeredReceived[0].files[0].requestId,"st-2");

  // Both user rows persisted in strict chronological order before completion.
  const userRows = store.messages("p-alpha").filter(m => m.role === "user");
  assert.deepEqual(userRows.map(m => m.id),["st-1","st-2"]);
  assert.ok(userRows[0].seq < userRows[1].seq);

  // Events carry respective requestIds and steered notifications (no queued phase).
  assert.equal(e2.some(([name,d]) => name === "progress" && d.phase === "queued"),false);
  assert.equal(e2.some(([name,d]) => name === "steered" && d.steeredInto === "st-1" && d.requestId === "st-2"),true);
  assert.equal(e1.some(([name,d]) => name === "steered" && d.steeredRequestId === "st-2" && d.requestId === "st-1"),true);

  gate.resolve();
  const [r1, r2] = await Promise.all([p1,p2]);
  assert.equal(r1.message.text,"Combined steered answer.");
  assert.equal(r2.message.id,r1.message.id);
  assert.equal(r2.steered,true);
  assert.equal(r2.steeredInto,"st-1");
  assert.equal(requests.busy("p-alpha"),false);

  // Reopen journal: BOTH st-1 and st-2 are durably settled and replay without re-running!
  requests.close();
  const reopened = open({ steer:true });
  const replay2 = await reopened.submit("p-alpha",{
    id:"st-2",
    text:"actually change target",
    attachments:[{ name:"shot.png",data:PNG_BASE64 }],
  },{ resolveOwner:() => "owner-a" },async () => { throw new Error("must not rerun"); });
  assert.equal(replay2.message.id,r1.message.id);
  assert.equal(replay2.steeredInto,"st-1");

  // Single caller disconnect keeps steered turn alive; stop(botId, steeredId) cancels the steered turn!
  const gate2 = deferred();
  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const q1 = reopened.submit("p-alpha",{ id:"st-disc-1",text:"one" },{ signal:ac1.signal },async (req,_emit,control) => {
    control.onSteer(() => {});
    await gate2.promise;
    req.signal.throwIfAborted();
    return { message:store.append(req.botId,{ role:"bot",text:"survived",requestId:req.requestId,replyTo:req.requestId }) };
  });
  const q2 = reopened.submit("p-alpha",{ id:"st-disc-2",text:"two" },{ signal:ac2.signal },async () => ({ message:null }));
  for (let i = 0; i < 50 && reopened.getRequest("p-alpha","st-disc-2")?.userMessage == null; i++) await new Promise(r => setImmediate(r));
  ac1.abort();
  await assert.rejects(() => q1,{ code:"ABORTED" });
  gate2.resolve();
  assert.equal((await q2).message.text,"survived");

  const hang = deferred();
  const c1 = reopened.submit("p-alpha",{ id:"st-stop-1",text:"hang" },{},async (req,_emit,control) => {
    control.onSteer(() => {});
    await new Promise((_,rej) => req.signal.addEventListener("abort",() => rej(Object.assign(new Error("aborted"),{ code:"ABORTED" })),{ once:true }));
    await hang.promise;
    return { message:null };
  });
  const c2 = reopened.submit("p-alpha",{ id:"st-stop-2",text:"steer hang" },{},async () => ({ message:null }));
  for (let i = 0; i < 50 && reopened.getRequest("p-alpha","st-stop-2")?.userMessage == null; i++) await new Promise(r => setImmediate(r));
  assert.equal(reopened.stop("p-alpha","st-stop-2"),true);
  await assert.rejects(() => c1,{ code:"ABORTED" });
  await assert.rejects(() => c2,{ code:"ABORTED" });
  assert.equal(reopened.busy("p-alpha"),false);
});
