require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
test("offline retry, owner isolation, durable acknowledgment and one cloud answer",async t => {
  const { createBotSync } = require("../../modules/bots/sync.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } },{ id:"b",name:"Beta" }];
  store.list(projects);
  store.update("penecho",{ sync:true });
  store.append("penecho",{ role:"user",text:"private" });
  store.update("p-a",{ sync:true,agent:"local-agent" });
  store.append("p-a",{ role:"user",text:"hi" });
  let offline = true, answers = 0;
  const sent = [];
  const cloudShare = { bots:async body => {
    if (offline) throw Error("offline");
    sent.push(body);
    return { bots:[{ profile:body.bots[0].profile,messages:[{ id:"q",text:"question",role:"user",from:"cloud",seq:7 }] }] };
  } };
  const engine = { async send(id,input) {
    answers++;
    store.append(id,{ ...input,role:"user" });
    return { message:store.append(id,{ role:"bot",text:"answer" }) };
  },stop(){},confirm(){},busy:() => false };
  const make = () => createBotSync({ directory,store,cloudShare,projects,engine });
  const sync = make();
  await sync.push("p-a");
  assert.ok(store.get("p-a").dirty);
  offline = false;
  await sync.retry(projects[0]);
  await make().retry(projects[0]);
  assert.equal(answers,1);
  assert.equal(sent.flatMap(b => b.bots[0].messages).filter(m => m.replyTo === "q").length,1);
  assert.equal(store.get("p-a").dirty,"");
  assert.doesNotMatch(JSON.stringify(sent),/private/);
  assert.equal(sent[0].bots[0].profile.agent,"local-agent");
  projects[0].cloud.owner = "two";
  const count = sent.length;
  await make().retry(projects[0]);
  assert.equal(sent.length,count);
});
test("device endpoint uses signed in account and five second timeout",async t => {
  const calls = [];
  const connector = { status:() => ({ origin:"https://example.invalid",accountSession:{ signedIn:true },account:{ id:"one" } }),
    cloudRequest:async (...a) => { calls.push(a); return { bots:[] }; } };
  const share = require("../../modules/cloud/cloud-share.js").createCloudShare({ store:{ projects:[] },connector });
  t.after(() => share.close());
  await share.bots({ bots:[] });
  assert.equal(calls[0][0],"/api/v1/device-sync/bots");
  assert.equal(calls[0][1].timeoutMs,5000);
  assert.equal(calls[0][1].method,"POST");
});
test("computer poll wakes bots immediately and fast mode stops when cleared",async t => {
  t.mock.timers.enable({ apis:["setTimeout"] });
  let fast = true, wakes = 0, rounds = 0;
  const connector = { cloudRequest:async () => ({ fast,bots:fast }) };
  const share = require("../../modules/cloud/cloud-share.js").createCloudShare({ store:{ projects:[] },connector });
  t.after(() => share.close());
  const poll = share.computerConnector(() => wakes++,async () => { rounds++; });
  await poll.cloudRequest("/api/v1/device-sync/computer");
  assert.equal(wakes,1);
  t.mock.timers.tick(1999); assert.equal(rounds,0);
  t.mock.timers.tick(1); assert.equal(rounds,1);
  await poll.cloudRequest("/api/v1/device-sync/computer");
  fast = false;
  await poll.cloudRequest("/api/v1/device-sync/computer");
  t.mock.timers.tick(2000); assert.equal(rounds,1);
});
test("a cloud start cannot bypass Free limits or acknowledge an unaccepted question",async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-limit-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const projects = [{ id:"a",name:"A",cloud:{ owner:"one",sync:true } }];
  store.list(projects);
  store.update("p-a",{ sync:true });
  for (let n=0;n<3;n++) store.append(store.create({ name:"local",scope:{ kind:"all" } }).id,{ role:"user" });
  let answered = 0;
  const acks = [];
  const cloudShare = { bots:async ({ bots }) => {
    acks.push(bots[0].ack);
    return { bots:[{ profile:{ ...bots[0].profile,startedAt:100 },messages:[{ seq:4,role:"user",id:"q",from:"cloud",text:"hi" }] }] };
  } };
  const sync = require("../../modules/bots/sync.js").createBotSync({ directory,store,projects,cloudShare,
    engine:{ send:async () => { answered++; throw Error("over limit"); } } });
  await sync.retry(projects[0]);
  await sync.retry(projects[0]);
  assert.equal(answered,0);
  assert.deepEqual(acks,[0,0]);
  assert.equal(store.get("p-a").startedAt,0);
});

function relay(t,respond,engine) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-relay-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const projects = [{ id:"a",name:"A",cloud:{ owner:"one",sync:true } }];
  store.list(projects);
  store.update("p-a",{ sync:true });
  const sent = [];
  const cloudShare = { bots:async ({ bots }) => {
    sent.push(bots);
    return { bots:bots.map(respond) };
  } };
  const restart = () => require("../../modules/bots/sync.js").createBotSync({ directory,store,projects,cloudShare,engine });
  return { store,sent,restart };
}
test("other computer conflict preserves dirty profile and both cursors",async t => {
  let conflict = false;
  const { store,sent,restart } = relay(t,({ profile }) => conflict ?
    { profile:{ id:profile.id },error:"BOT_OTHER_COMPUTER" } :
    { profile,messages:[{ id:"notice",seq:9,from:"cloud",role:"notice" }] });
  store.append("p-a",{ role:"user",text:"old" });
  await restart().retry();
  conflict = true;
  store.append("p-a",{ role:"user",text:"pending" });
  const before = store.get("p-a");
  await restart().retry();
  await restart().retry();
  assert.deepEqual(sent[2],sent[1]);
  assert.equal(sent[2][0].ack,9);
  assert.deepEqual(store.get("p-a"),before);
});
test("newer Cloud sync off persists until locally re-enabled",async t => {
  const remoteClock = Date.now()+60000;
  const { store,sent,restart } = relay(t,({ profile }) => ({ profile:profile.syncAt <= remoteClock ?
    { ...profile,sync:false,syncAt:remoteClock,updated:profile.updated+1000 } : profile }));
  store.append("p-a",{ role:"user",text:"old" });
  await restart().retry();
  assert.equal(store.get("p-a").sync,false);
  assert.equal(store.get("p-a").dirty,"");
  store.append("p-a",{ role:"user",text:"private" });
  await restart().retry();
  assert.equal(sent.slice(1).flat().length,0);
  const sync = restart();
  assert.equal(sync.syncAt(store.get("p-a")),remoteClock);
  sync.changedSync(store.update("p-a",{ sync:true }));
  await restart().retry();
  assert.ok(sent.at(-1)[0].profile.syncAt > remoteClock);
  assert.equal(store.get("p-a").sync,true);
  assert.deepEqual(sent.at(-1)[0].messages.map(m => m.text),["old","private"]);
});
test("decisions run once across restart, acknowledge repeats and revise expired cards",async t => {
  const calls = [];
  const decisions = ["accept","decline","expired"].map((confirmId,i) => ({ id:crypto.randomUUID(),confirmId,yes:i!==1 }));
  const { store,sent,restart } = relay(t,({ profile,messages }) => ({ profile,decisions,
    messages:messages.filter(m => m.rev === 0).map(m => ({ ...m,from:"cloud",rev:1,card:{ ...m.card,done:"sent" } }))
  }),{
    async confirm(id,key,yes) {
      calls.push([id,key,yes]);
      if (key === "expired") throw Error("expired");
      const old = store.messages(id).find(m => m.card.confirmId === key);
      return { message:store.append(id,{ ...old,rev:1,card:{ ...old.card,done:yes?"confirmed":"declined" } }) };
    }
  });
  for (const { confirmId } of decisions) store.append("p-a",{ role:"bot",card:{ type:"confirm",confirmId,done:"" } });
  await restart().retry();
  await restart().retry();
  assert.deepEqual(calls,decisions.map(d => ["p-a",d.confirmId,d.yes]));
  assert.deepEqual(sent[1][0].decisionAcks,decisions.map(d => d.id));
  assert.deepEqual(sent[1][0].messages.map(m => m.card.done),["confirmed","declined","failed"]);
  assert.ok(sent[1][0].messages.every(m => m.rev > 1 && m.from === "computer"));
  assert.deepEqual(sent.at(-1)[0].decisionAcks,sent[1][0].decisionAcks);
});
test("a write during upload cannot override Cloud sync off",async t => {
  const { store,restart } = relay(t,({ profile }) => {
    store.append("p-a",{ role:"user",text:"while syncing" });
    store.update("p-a",{ updated:profile.updated+2 });
    return { profile:{ ...profile,sync:false,syncAt:1,updated:profile.updated+1 } };
  });
  await restart().retry();
  assert.equal(store.get("p-a").sync,false);
});
test("bot sync uses the computer round's stable id across sign-out and sign-in",async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-identity-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const rounds = [], uploads = [];
  const configuration = { accountToken:"first-session" };
  const connector = {
    configuration,
    status:() => ({ origin:"https://example.invalid",accountSession:{ signedIn:!!configuration.accountToken },account:{ id:"one" } }),
    signOut:async () => { configuration.accountToken = ""; },
    async cloudRequest(route,{ body }) {
      if (route === "/api/v1/device-sync/computer") rounds.push(body.id);
      if (route === "/api/v1/device-sync/bots") uploads.push(body.computer);
      return {};
    }
  };
  const share = require("../../modules/cloud/cloud-share.js").createCloudShare({
    store:{ projects:[] },connector,computerId:() => computer.id(),
    signIn:async () => { configuration.accountToken = "second-session"; }
  });
  t.after(() => share.close());
  const computer = require("../../modules/cloud/computer.js").createComputer({
    directory,everyMs:0,name:() => "Test Mac",connector:share.computerConnector(() => {}),
    service:{ agents:{ available:() => [] },runs:new Map() },
    cloudShare:{ synced:() => [{ key:"project",rev:1 }] }
  });
  t.after(() => computer.close());
  await computer.round();
  await share.bots({ bots:[] });
  await share.signOut();
  assert.equal(connector.status().accountSession.signedIn,false);
  await share.signIn();
  await computer.round();
  await share.bots({ bots:[] });
  assert.ok(rounds[0]);
  assert.deepEqual(rounds,[rounds[0],rounds[0]]);
  assert.deepEqual(uploads,rounds);
});
test("message appended after Cloud sync off is rejected even with a newer Mac profile",async t => {
  const accepted = [];
  const off = { sync:false,syncAt:100,updated:100 };
  const { store,sent,restart } = relay(t,({ profile,messages }) => {
    if ((profile.syncAt ?? 0) > off.syncAt) accepted.push(...messages);
    return { profile:{ ...profile,...off } };
  });
  store.append("p-a",{ role:"user",text:"private after off" });
  assert.ok(store.get("p-a").updated > off.updated);
  await restart().retry();
  assert.equal(store.get("p-a").sync,false);
  assert.equal(store.get("p-a").dirty,"");
  await restart().retry();
  assert.deepEqual(accepted,[]);
  assert.equal(sent[0][0].profile.syncAt,0);
  assert.deepEqual(sent.slice(1).flat(),[]);
});
test("a newer profile without a newer sync clock cannot turn sync off",async t => {
  const { store,restart } = relay(t,({ profile }) => ({
    profile:{ ...profile,updated:profile.updated+100,sync:false,name:"renamed" }
  }));
  await restart().retry();
  assert.equal(store.get("p-a").name,"renamed");
  assert.equal(store.get("p-a").sync,true);
});
test("a newer penecho.ai profile keeps this computer's sidebar choice",async t => {
  const { createBotSync } = require("../../modules/bots/sync.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-pin-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  store.list(projects);
  store.update("p-a",{ sync:true,pinned:true });
  store.append("p-a",{ role:"user",text:"hi" });
  const cloudShare = { bots:async body => {
    const profile = body.bots[0].profile;
    return { bots:[{ profile:{ ...profile,pinned:false,name:"Renamed online",updated:profile.updated+1000 },messages:[] }] };
  } };
  const engine = { send(){},stop(){},confirm(){},busy:() => false };
  await createBotSync({ directory,store,cloudShare,projects,engine }).retry(projects[0]);
  assert.equal(store.get("p-a").name,"Renamed online");
  assert.equal(store.get("p-a").pinned,true);
});
test("synced bot propagates local agent changes both ways and ignores unknown remote presets",async t => {
  const { createBotSync } = require("../../modules/bots/sync.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-agent-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  store.list(projects);
  store.update("p-a",{ sync:true,agent:"preset-claude" });
  store.append("p-a",{ role:"user",text:"hi" });
  const known = new Map([["preset-claude",{ id:"preset-claude",agent:"claude" }],["preset-codex",{ id:"preset-codex",agent:"codex" }]]);
  const presets = { get:id => known.get(id) || null };
  let remoteAgent = "preset-codex";
  const sent = [];
  const cloudShare = { bots:async body => {
    const profile = body.bots[0].profile;
    sent.push(profile.agent);
    return { bots:[{ profile:{ ...profile,agent:remoteAgent,updated:profile.updated+1000 },messages:[] }] };
  } };
  const engine = { send(){},stop(){},confirm(){},busy:() => false };
  const sync = createBotSync({ directory,store,cloudShare,projects,engine,presets });
  await sync.retry(projects[0]);
  assert.equal(sent[0],"preset-claude");
  assert.equal(store.get("p-a").agent,"preset-codex");
  // Unknown remote preset is rejected locally; Auto ("") is always accepted.
  remoteAgent = "unknown-preset";
  await sync.retry(projects[0]);
  assert.equal(store.get("p-a").agent,"preset-codex");
  remoteAgent = "";
  await sync.retry(projects[0]);
  assert.equal(store.get("p-a").agent,"");
});
test("long-running cloud inference does not block subsequent sync rounds, links intermediate cards, and never duplicates on reconnect", async t => {
  const { createBotSync } = require("../../modules/bots/sync.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-nonblock-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  store.list(projects);
  store.update("p-a",{ sync:true });

  const uploaded = [];
  let cloudRound = 0;
  const cloudShare = {
    async bots(body) {
      cloudRound++;
      uploaded.push(body.bots[0]);
      // Round 1 delivers cloud user message q-long; subsequent rounds simulate reconnects/polls.
      const msgs = cloudRound === 1
        ? [{ id:"q-long",text:"deploy latest cloud",role:"user",from:"cloud",seq:10 }]
        : [];
      return { bots:[{ profile:body.bots[0].profile,messages:msgs }] };
    },
  };

  let releaseInference, onEventCaptured;
  let sendCount = 0;
  let cardId = "", replyId = "";
  const engine = {
    send(id,input,{ onEvent }) {
      sendCount++;
      onEventCaptured = onEvent;
      store.append(id,{ ...input,role:"user" });
      return new Promise(resolve => {
        releaseInference = () => {
          const cardMsg = store.append(id,{
            role:"bot",
            text:"",
            card:{ type:"confirm",confirmId:"c-1",title:"Deploy Cloud",done:"" },
            requestId:input.id,
            replyTo:input.id,
          });
          cardId = cardMsg.id;
          onEvent("message",{ requestId:input.id,message:cardMsg });
          const finalMsg = store.append(id,{
            role:"bot",
            text:"Ready for your confirmation.",
            requestId:input.id,
            replyTo:input.id,
          });
          replyId = finalMsg.id;
          resolve({ message:finalMsg });
        };
      });
    },
    confirm(){},
    stop(){},
    busy:() => false,
  };

  const sync = createBotSync({ directory,store,cloudShare,projects,engine });
  t.after(() => sync.close());

  // Round 1 returns immediately without blocking on the slow inference!
  await sync.retry();
  assert.equal(sendCount,1);
  assert.equal(cloudRound,1);

  // Round 2 (reconnect/poll while inference is STILL running) succeeds immediately and does NOT duplicate inference!
  await sync.retry();
  assert.equal(cloudRound,2);
  assert.equal(sendCount,1,"in-flight cloud request must never be re-dispatched");

  // Complete inference: card + final reply are linked to q-long with original IDs and pushed back.
  releaseInference();
  for (let i = 0; i < 50 && !uploaded.flatMap(b => b.messages).some(m => m.id === replyId); i++) {
    await new Promise(r => setTimeout(r,10));
  }
  const allUploadedMsgs = uploaded.flatMap(b => b.messages);
  const uploadedCard = allUploadedMsgs.find(m => m.id === cardId);
  const uploadedReply = allUploadedMsgs.find(m => m.id === replyId);
  assert.ok(uploadedCard,"confirm card was uploaded with original ID");
  assert.equal(uploadedCard.replyTo,"q-long");
  assert.ok(uploadedReply,"final reply was uploaded with original ID");
  assert.equal(uploadedReply.replyTo,"q-long");

  // Subsequent reconnect after restart must NEVER re-run q-long or echo a fresh mutation.
  const syncAfterRestart = createBotSync({ directory,store,cloudShare,projects,engine });
  t.after(() => syncAfterRestart.close());
  await syncAfterRestart.retry();
  assert.equal(sendCount,1,"reconnected sync must never duplicate answered cloud request");
});

test("cloud delivery errors: recoverable failures retry when available, uncertain/cancelled persist across restart, shutdown abort retries cleanly", async t => {
  const { createBotSync } = require("../../modules/bots/sync.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-delivery-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  t.after(() => store.close?.());
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  store.list(projects);
  store.update("p-a",{ sync:true });

  const stateFile = path.join(directory,"bots","sync-state.json");
  const readSyncState = () => JSON.parse(fs.readFileSync(stateFile,"utf8"));

  let delivered = false;
  const uploaded = [];
  const cloudShare = {
    async bots(body) {
      uploaded.push(body.bots[0]);
      const msgs = !delivered ? [
        { id:"q-recover",text:"retry me",role:"user",from:"cloud",seq:1 },
        { id:"q-uncertain",text:"uncertain write",role:"user",from:"cloud",seq:2 },
        { id:"q-stopped",text:"user stop",role:"user",from:"cloud",seq:3 },
      ] : [];
      delivered = true;
      return { bots:[{ profile:body.bots[0].profile,messages:msgs }] };
    },
  };

  let recoverAvailable = false;
  const counts = new Map();
  const seenOwners = [];
  const engine = {
    async send(id,input,opts) {
      counts.set(input.id,(counts.get(input.id) || 0) + 1);
      seenOwners.push(opts?.owner || opts?.resolveOwner?.());
      if (input.id === "q-recover") {
        if (!recoverAvailable) {
          throw Object.assign(new Error("agent temporarily unavailable"),{ code:"BOT_NO_AGENT" });
        }
        return { message:store.append(id,{ role:"bot",text:"recovered answer",requestId:input.id,replyTo:input.id }) };
      }
      if (input.id === "q-uncertain") {
        throw Object.assign(new Error("write uncertain"),{ code:"BOT_WRITE_UNCERTAIN" });
      }
      if (input.id === "q-stopped") {
        throw Object.assign(new Error("stopped by user"),{ code:"ABORTED" });
      }
      return { message:store.append(id,{ role:"bot",text:"ok",requestId:input.id,replyTo:input.id }) };
    },
    confirm(){},
    stop(){},
    busy:() => false,
  };

  const sync1 = createBotSync({ directory,store,cloudShare,projects,engine });
  t.after(() => sync1.close());

  // Round 1: q-recover gets retry status, q-uncertain gets uncertain, q-stopped gets cancelled.
  await sync1.retry();
  assert.equal(counts.get("q-recover"),1);
  assert.equal(counts.get("q-uncertain"),1);
  assert.equal(counts.get("q-stopped"),1);
  assert.ok(seenOwners.every(o => o === "one"),"sync passes resolved owner into engine.send");

  const persistedAfterFail = readSyncState()["p-a"].deliveries;
  assert.equal(persistedAfterFail["q-recover"].status,"retry");
  assert.equal(persistedAfterFail["q-recover"].code,"BOT_NO_AGENT");
  assert.equal(persistedAfterFail["q-recover"].attempts,1);
  assert.equal(persistedAfterFail["q-uncertain"].status,"uncertain");
  assert.equal(persistedAfterFail["q-stopped"].status,"cancelled");

  // Round 2: availability returns -> q-recover retries and succeeds, clearing its delivery entry;
  // q-uncertain and q-stopped are NEVER retried.
  recoverAvailable = true;
  await sync1.retry();
  assert.equal(counts.get("q-recover"),2);
  assert.equal(counts.get("q-uncertain"),1);
  assert.equal(counts.get("q-stopped"),1);
  const persistedAfterRecover = readSyncState()["p-a"].deliveries;
  assert.equal(persistedAfterRecover["q-recover"],undefined,"succeeded delivery entry is cleared");
  assert.equal(persistedAfterRecover["q-uncertain"].status,"uncertain");
  assert.equal(persistedAfterRecover["q-stopped"].status,"cancelled");

  // Recreate/restart sync: q-uncertain and q-stopped STILL must NOT be re-dispatched.
  sync1.close();
  const sync2 = createBotSync({ directory,store,cloudShare,projects,engine });
  t.after(() => sync2.close());
  await sync2.retry();
  assert.equal(counts.get("q-uncertain"),1,"uncertain write never auto-retries after restart");
  assert.equal(counts.get("q-stopped"),1,"user-cancelled message never auto-retries after restart");

  // Shutdown abort from sync.close() does NOT persist a terminal failure so next startup retries cleanly.
  let releaseShutdownReq;
  let shutdownAttempts = 0;
  const shutdownCloud = {
    async bots(body) {
      const msgs = shutdownAttempts === 0
        ? [{ id:"q-shutdown",text:"interrupted by shutdown",role:"user",from:"cloud",seq:10 }]
        : [];
      return { bots:[{ profile:body.bots[0].profile,messages:msgs }] };
    },
  };
  const shutdownEngine = {
    send(id,input,{ signal }) {
      shutdownAttempts++;
      if (shutdownAttempts === 1) {
        return new Promise((_,reject) => {
          const onAbort = () => reject(Object.assign(new Error("aborted on close"),{ code:"ABORTED" }));
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort",onAbort,{ once:true });
          releaseShutdownReq = onAbort;
        });
      }
      return Promise.resolve({ message:store.append(id,{ role:"bot",text:"completed after restart",requestId:input.id,replyTo:input.id }) });
    },
    confirm(){},
    stop(){},
    busy:() => false,
  };
  const syncShutdown = createBotSync({ directory,store,cloudShare:shutdownCloud,projects,engine:shutdownEngine });
  await syncShutdown.retry();
  assert.equal(shutdownAttempts,1);
  syncShutdown.close();
  await new Promise(r => setTimeout(r,10));
  assert.equal(readSyncState()["p-a"].deliveries?.["q-shutdown"],undefined,"shutdown abort must not persist terminal failure");

  const syncRestart = createBotSync({ directory,store,cloudShare:shutdownCloud,projects,engine:shutdownEngine });
  t.after(() => syncRestart.close());
  await syncRestart.retry();
  assert.equal(shutdownAttempts,2,"shutdown-aborted cloud message retries cleanly after restart");
  assert.ok(store.messages("p-a").some(m => m.replyTo === "q-shutdown" && m.text === "completed after restart"));
});

test("sync rounds use indexed store lookups without full-history scans or redundant saves on unchanged rounds", async t => {
  const { createBotSync } = require("../../modules/bots/sync.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-indexed-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const rawStore = require("../../modules/bots/store.js").createBotStore({ directory });
  t.after(() => rawStore.close?.());
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  rawStore.list(projects);
  rawStore.update("p-a",{ sync:true });
  for (let i = 0; i < 40; i++) {
    rawStore.append("p-a",{ role:i % 2 === 0 ? "user" : "bot",text:`hist-${i}` });
  }
  const confirmId = crypto.randomUUID();
  rawStore.append("p-a",{ role:"bot",text:"",card:{ type:"confirm",confirmId,done:"" } });

  let unboundedScans = 0;
  let afterZeroScans = 0;
  let getMessageCalls = 0;
  let findConfirmCalls = 0;
  let unansweredCalls = 0;
  const wrappedStore = {
    ...rawStore,
    messages(id,opts) {
      if (!opts || opts.after == null) unboundedScans++;
      else if (opts.after === 0) afterZeroScans++;
      return rawStore.messages(id,opts);
    },
    getMessage(id,msgId) {
      getMessageCalls++;
      return rawStore.getMessage(id,msgId);
    },
    findConfirmMessage(id,cid) {
      findConfirmCalls++;
      return rawStore.findConfirmMessage(id,cid);
    },
    unansweredCloudUserMessages(id) {
      unansweredCalls++;
      return rawStore.unansweredCloudUserMessages(id);
    },
  };

  let roundNum = 0;
  const decisionId = crypto.randomUUID();
  const confirmOwners = [];
  const cloudShare = {
    async bots({ bots }) {
      roundNum++;
      const row = bots[0];
      if (roundNum === 1) {
        return {
          bots:[{
            profile:row.profile,
            messages:[{ id:"remote-note-1",seq:50,from:"cloud",role:"notice",text:"hello" }],
            decisions:[{ id:decisionId,confirmId,yes:false }],
          }],
        };
      }
      return { bots:[{ profile:row.profile,messages:[],decisions:[] }] };
    },
  };
  const engine = {
    send:async () => ({}),
    async confirm(id,cid,yes,opts) {
      confirmOwners.push(opts?.owner);
      const card = rawStore.findConfirmMessage(id,cid);
      return { message:rawStore.append(id,{ ...card,rev:card.rev + 1,card:{ ...card.card,done:yes ? "confirmed" : "declined" } }) };
    },
    stop(){},
    busy:() => false,
  };

  const sync = createBotSync({ directory,store:wrappedStore,cloudShare,projects,engine });
  t.after(() => sync.close());

  // Round 1 (initial sync + remote message + decision) -> triggers follow-up push for revised card/ack.
  await sync.retry();
  assert.equal(unboundedScans,0,"sync never calls unbounded store.messages(id)");
  assert.equal(afterZeroScans,1,"only the initial cursor upload (s.seq === 0) reads after: 0");

  // Round 2: completely unchanged round.
  afterZeroScans = 0;
  const stateFile = path.join(directory,"bots","sync-state.json");
  const statBefore = fs.statSync(stateFile,{ bigint:true });
  await new Promise(r => setTimeout(r,15));
  await sync.retry();
  const statAfter = fs.statSync(stateFile,{ bigint:true });

  assert.equal(unboundedScans,0,"sync must never run full-history scans when indexed store methods exist");
  assert.equal(afterZeroScans,0,"subsequent sync rounds must never re-read from after: 0");
  assert.ok(getMessageCalls >= 1,"remote merge uses store.getMessage");
  assert.ok(findConfirmCalls >= 2,"relayDecisions uses store.findConfirmMessage");
  assert.ok(unansweredCalls >= 2,"sync uses store.unansweredCloudUserMessages");
  assert.deepEqual(confirmOwners,["one"],"relayDecisions passes resolved owner to engine.confirm");
  assert.equal(statAfter.mtimeNs,statBefore.mtimeNs,"unchanged sync round must not rewrite sync-state.json");
});

test("cloud-synced follow-up message steers into active turn and marks both answered without duplicate publish or re-dispatch", async t => {
  const { createBotSync } = require("../../modules/bots/sync.js");
  const { createBotEngine } = await import("../../modules/bots/engine.mjs");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"sync-steer-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  t.after(() => store.close?.());
  const projects = [{ id:"a",name:"Alpha",cloud:{ sync:true,owner:"one" } }];
  store.list(projects);
  store.update("p-a",{ sync:true });

  let releaseTurn;
  const turnEntered = new Promise(resolve => { releaseTurn = { notify:resolve, release:null }; });
  const turnGate = new Promise(resolve => { releaseTurn.release = resolve; });
  const steeredTexts = [];
  let sessionRuns = 0;

  const engine = createBotEngine({
    directory,
    store,
    projects,
    presets:{ list:() => ({ presets:[{ id:"ag",agent:"antigravity",available:true,answers:true }] }),get:() => ({ id:"ag",agent:"antigravity",available:true,answers:true }) },
    runAgentSession:async ({ request,onSteerReady }) => {
      sessionRuns++;
      onSteerReady?.(async steerInput => {
        steeredTexts.push(steerInput.text);
        return true;
      });
      releaseTurn.notify();
      await turnGate;
      onSteerReady?.(null);
      return { text:`Handled ${request.text} + ${steeredTexts.join(",")}`,finish:"completed" };
    },
  });
  t.after(() => engine.close());

  let roundNum = 0;
  const published = [];
  const uploaded = [];
  const cloudShare = {
    botOwner:() => "one",
    async bots({ bots }) {
      roundNum++;
      uploaded.push(...bots[0].messages);
      if (roundNum === 1) {
        return { bots:[{ profile:bots[0].profile,messages:[{ id:"q-c1",seq:1,role:"user",from:"cloud",text:"deploy cloud" }] }] };
      }
      if (roundNum === 2) {
        return { bots:[{ profile:bots[0].profile,messages:[{ id:"q-c2",seq:2,role:"user",from:"cloud",text:"only auth" }] }] };
      }
      return { bots:[{ profile:bots[0].profile,messages:[] }] };
    },
  };

  const sync = createBotSync({
    directory,
    store,
    cloudShare,
    projects,
    engine,
    publish:(_id,msg) => published.push(msg),
  });
  t.after(() => sync.close());

  // Round 1 starts q-c1.
  await sync.retry();
  await turnEntered;
  assert.equal(engine.busy("p-a"),true);

  // Round 2 delivers q-c2 while q-c1 is still running -> steers directly into active turn!
  await sync.retry();
  for (let i = 0; i < 50 && steeredTexts.length < 1; i++) await new Promise(r => setTimeout(r,10));
  assert.deepEqual(steeredTexts,["only auth"]);

  // Finish active steered turn.
  releaseTurn.release();
  for (let i = 0; i < 100 && engine.busy("p-a"); i++) await new Promise(r => setTimeout(r,10));
  await new Promise(r => setTimeout(r,30));

  assert.equal(sessionRuns,1,"q-c2 steered into q-c1 in a single session");
  const botReplies = store.messages("p-a").filter(m => m.role === "bot");
  assert.equal(botReplies.length,1);
  assert.deepEqual(botReplies[0].answeredIds,["q-c1","q-c2"]);
  assert.equal(published.filter(m => m.id === botReplies[0].id).length,1,"bot reply published once without duplicates");
  assert.deepEqual(store.unansweredCloudUserMessages("p-a"),[],"both q-c1 and q-c2 marked answered in store index");

  // Reopen sync after restart -> neither q-c1 nor q-c2 is re-dispatched!
  sync.close();
  const sync2 = createBotSync({ directory,store,cloudShare,projects,engine });
  t.after(() => sync2.close());
  await sync2.retry();
  assert.equal(sessionRuns,1,"neither cloud message re-dispatches after restart");
});
