require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const projects = [{ id:"alpha",name:"Alpha",cloud:{ sync:true,owner:"owner" } }];
function fixture(t) {
  const { createBotStore } = require("../../modules/bots/store.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bots-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  let time = 100;
  const open = () => {
    const s = createBotStore({ directory,now:() => ++time });
    t.after(() => s.close?.());
    return s;
  };
  const store = open();
  store.list(projects);
  return { store,open,root:path.join(directory,"bots"),legacy:path.join(directory,"assistant") };
}

test("defaults persist edits and custom bots retain history across archive and restore", t => {
  const { store,open } = fixture(t);
  store.update("p-alpha",{ name:"Edited",notify:{ ready:false } });
  const bot = store.create({ name:"Helper",scope:{ kind:"all" },agent:"saved" });
  assert.match(bot.id,/^b-[0-9a-f]{12}$/);
  assert.equal(bot.isDefault,false);
  store.append(bot.id,{ role:"user",text:"Hi" });
  assert.ok(store.archive(bot.id).archivedAt);
  const again = open();
  assert.equal(again.list(projects).length,4);
  assert.equal(again.get("p-alpha").name,"Edited");
  assert.equal(again.get("p-alpha").notify.needs,true);
  assert.equal(again.restore(bot.id).archivedAt,0);
  assert.equal(again.messages(bot.id)[0].text,"Hi");
  assert.throws(() => again.get("../outside"),{ code:"BOT_NOT_FOUND",status:404 });
  assert.throws(() => again.create({ name:"Bad",scope:{ kind:"project" } }),{ code:"BOT_SCOPE" });
});

test("local sequences, revisions, paging and unread survive reopening", t => {
  const { store,open,root } = fixture(t);
  const id = "p-alpha";
  const first = store.append(id,{ role:"user",text:"Hello",seq:99 });
  assert.equal(first.seq,1);
  assert.equal(store.get(id).startedAt,first.at);
  const card = store.append(id,{ role:"bot",card:{ type:"task",state:"running" } });
  assert.equal(store.unread(id),1);
  const next = store.append(id,{ ...card,rev:1,card:{ ...card.card,state:"ready" } });
  assert.equal(next.seq,3);
  assert.deepEqual(open().messages(id,{ after:1,limit:1 }),[next]);
  assert.equal(store.unread(id),1);
  store.markRead(id,3);
  store.markRead(id,1);
  assert.equal(open().unread(id),0);
  assert.equal(fs.readFileSync(path.join(root,id+".jsonl"),"utf8").trim().split("\n").length,3);
  assert.equal(store.append(id,{ role:"notice",text:"Done" }).seq,4);
  assert.equal(store.unread(id),1);
});

test("legacy local and owner hashes import once into the matching bots with private modes", t => {
  const { store,open,root,legacy } = fixture(t);
  fs.mkdirSync(legacy);
  for (const [scope,owner] of [["alpha","owner"],["",""],["alpha","other"]]) {
    const hash = crypto.createHash("sha256").update(JSON.stringify([scope,owner])).digest("hex");
    const turns = [{ id:"turn",at:10,question:"Question",answer:owner || "local" }];
    fs.writeFileSync(path.join(legacy,hash+".json"),JSON.stringify({ turns }));
  }
  store.importAssistant(legacy,projects);
  open().importAssistant(legacy,projects);
  for (const [id,answer] of [["p-alpha","owner"],["penecho","local"]]) {
    assert.deepEqual(store.messages(id).map(m => [m.role,m.text]),[["user","Question"],["bot",answer]]);
    assert.equal(store.unread(id),0);
  }
  assert.ok(fs.existsSync(path.join(root,".assistant-imported")));
  assert.equal(fs.statSync(root).mode & 0o777,0o700);
  for (const file of fs.readdirSync(root)) assert.equal(fs.statSync(path.join(root,file)).mode & 0o777,0o600);
});

test("a torn last line is skipped and the next append is readable", t => {
  const { store,open,root } = fixture(t);
  const first = store.append("penecho",{ role:"user",text:"Hello" });
  fs.appendFileSync(path.join(root,"penecho.jsonl"),'{"id":"torn');
  const again = open();
  assert.deepEqual(again.messages("penecho"),[first]);
  const second = again.append("penecho",{ role:"bot",text:"Hi" });
  assert.deepEqual(open().messages("penecho"),[first,second]);
});

test("two stores converge in either merge order and sequence paging never skips a late arrival", t => {
  const a = fixture(t).store, b = fixture(t).store;
  const { mergeMessages } = require("../../packages/shared/bots-core.js");
  const id = "p-alpha";
  const local = a.append(id,{ role:"bot",at:20,text:"Later" });
  const remote = b.append(id,{ role:"user",from:"cloud",at:10,text:"Earlier" });
  const left = mergeMessages(a.messages(id),b.messages(id));
  const right = mergeMessages(b.messages(id),a.messages(id));
  assert.deepEqual(left,right);
  assert.deepEqual(left,[remote,local]);
  const late = a.append(id,remote);
  assert.deepEqual(a.messages(id),[late,local]);
  assert.deepEqual(a.messages(id,{ after:0,limit:1 }),[local]);
  assert.deepEqual(a.messages(id,{ after:local.seq,limit:1 }),[late]);
});

test("the sidebar choice is saved and starts off", t => {
  const { store,open } = fixture(t);
  assert.equal(store.get("p-alpha").pinned,false);
  store.update("p-alpha",{ pinned:true });
  assert.equal(open().get("p-alpha").pinned,true);
});

test("appended messages persist optional requestId and replyTo across reopen", t => {
  const { store,open } = fixture(t);
  const id = "p-alpha";
  const plain = store.append(id,{ role:"user",text:"Plain" });
  assert.equal("requestId" in plain,false);
  assert.equal("replyTo" in plain,false);

  const user = store.append(id,{ id:"req-1",role:"user",text:"Ask",requestId:"req-1" });
  const reply = store.append(id,{ role:"bot",text:"Answer",requestId:"req-1",replyTo:"req-1" });
  assert.equal(user.requestId,"req-1");
  assert.equal(reply.requestId,"req-1");
  assert.equal(reply.replyTo,"req-1");

  const reloaded = open().messages(id);
  assert.equal(reloaded.find(m => m.id === "req-1").requestId,"req-1");
  const reloadedReply = reloaded.find(m => m.id === reply.id);
  assert.equal(reloadedReply.requestId,"req-1");
  assert.equal(reloadedReply.replyTo,"req-1");
});

test("attachments persist metadata with private modes and validate paths and ownership", t => {
  const { store,open,root } = fixture(t);
  const id = "p-alpha";
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dAAAAAASUVORK5CYII=","base64");
  const saved = store.saveAttachment(id,{
    name:"shot.png",
    data:png.toString("base64"),
    owner:"alice",
    requestId:"req-img",
  });
  assert.match(saved.id,/^[0-9a-f-]{36}\.png$/i);
  assert.equal(saved.name,"shot.png");
  assert.equal(saved.image,true);
  assert.equal(saved.mime,"image/png");
  assert.equal(saved.owner,"alice");
  assert.equal(saved.requestId,"req-img");

  const localPath = store.attachmentPath(id,saved.id);
  assert.ok(localPath);
  assert.equal(fs.readFileSync(localPath).equals(png),true);
  assert.equal(fs.statSync(localPath).mode & 0o777,0o600);
  assert.equal(fs.statSync(localPath + ".meta.json").mode & 0o777,0o600);
  assert.equal(fs.statSync(path.join(root,"attachments")).mode & 0o777,0o700);
  assert.equal(fs.statSync(path.join(root,"attachments",id)).mode & 0o777,0o700);

  // Path traversal and missing lookups always return null.
  assert.equal(store.attachmentPath("../outside",saved.id),null);
  assert.equal(store.attachmentPath(id,"../" + saved.id),null);
  assert.equal(store.attachmentPath(id,saved.id + ".meta.json"),null);
  assert.equal(store.attachmentPath(id,"00000000-0000-0000-0000-000000000000.png"),null);
  assert.equal(store.attachmentPath("penecho",saved.id),null);

  // Symlink inside attachments directory is refused.
  const outsideFile = path.join(root,"secret.txt");
  fs.writeFileSync(outsideFile,"secret",{ mode:0o600 });
  const fakeUuid = "11111111-1111-4111-8111-111111111111.txt";
  fs.symlinkSync(outsideFile,path.join(root,"attachments",id,fakeUuid));
  assert.equal(store.attachmentPath(id,fakeUuid),null);

  // Ownership and requestId verification survive reopen.
  const again = open();
  const resolved = again.resolveAttachment(id,saved.id,{ owner:"alice" });
  assert.ok(resolved);
  assert.equal(resolved.path,localPath);
  assert.equal(resolved.name,"shot.png");
  assert.equal(resolved.owner,"alice");
  assert.equal(resolved.requestId,"req-img");

  assert.equal(again.resolveAttachment(id,saved.id,{ owner:"bob" }),null);
  assert.equal(again.resolveAttachment(id,saved.id,{ owner:"" }),null);
  assert.equal(again.resolveAttachment(id,saved.id,{ owner:"alice",requestId:"other" }),null);
  assert.equal(again.resolveAttachment("penecho",saved.id,{ owner:"alice" }),null);

  // Appending message with files preserves metadata fields cleanly.
  const msg = again.append(id,{ role:"user",text:"look",requestId:"req-img",files:[saved] });
  assert.equal(msg.files[0].owner,"alice");
  assert.equal(msg.files[0].requestId,"req-img");
});

test("indexed helpers provide O(1) lookups, pending confirm ids, unanswered cloud queries and idempotent close", t => {
  const { store,open,root } = fixture(t);
  const id = "p-alpha";

  assert.equal(store.lastSeq(id),0);
  assert.equal(store.getMessage(id,"missing"),null);
  assert.equal(store.findConfirmMessage(id,"c-missing"),null);
  assert.deepEqual([...store.pendingConfirmRequestIds(id)],[]);
  assert.deepEqual(store.unansweredCloudUserMessages(id),[]);

  const u1 = store.append(id,{ id:"u-1",role:"user",from:"computer",text:"local ask",requestId:"u-1" });
  const c1 = store.append(id,{ id:"cloud-1",role:"user",from:"cloud",text:"cloud answered by replyTo",requestId:"cloud-1" });
  store.append(id,{ id:"bot-1",role:"bot",text:"reply 1",replyTo:"cloud-1" });
  const c2 = store.append(id,{ id:"cloud-2",role:"user",from:"cloud",text:"cloud answered by requestId" });
  store.append(id,{ id:"bot-2",role:"bot",text:"reply 2",requestId:"cloud-2" });
  const c3 = store.append(id,{ id:"cloud-3",role:"user",from:"cloud",text:"cloud unanswered" });

  const confirm = store.append(id,{
    id:"confirm-msg-1",
    role:"bot",
    text:"",
    requestId:"u-1",
    replyTo:"u-1",
    card:{ type:"confirm",confirmId:"cfm-1",title:"Deploy",state:"publish",done:"" },
  });
  const confirm2 = store.append(id,{
    id:"confirm-msg-2",
    role:"bot",
    text:"",
    replyTo:"req-other",
    card:{ type:"confirm",confirmId:"cfm-2",title:"Delete",state:"delete",done:"" },
  });

  // SQLite history index exists with private 0o600 permissions.
  const idxPath = path.join(root,"history-index.sqlite");
  assert.equal(fs.existsSync(idxPath),true);
  assert.equal(fs.statSync(idxPath).mode & 0o777,0o600);

  assert.equal(store.lastSeq(id),confirm2.seq);
  assert.deepEqual(store.getMessage(id,"u-1"),u1);
  assert.deepEqual(store.findConfirmMessage(id,"cfm-1"),confirm);
  assert.deepEqual(new Set(store.pendingConfirmRequestIds(id)),new Set(["u-1","req-other"]));
  assert.deepEqual(store.unansweredCloudUserMessages(id),[c3]);

  // Resolving confirm card rev=1 updates both findConfirmMessage and pendingConfirmRequestIds.
  const resolvedConfirm = store.append(id,{
    ...confirm,
    rev:1,
    card:{ ...confirm.card,done:"approved" },
  });
  assert.deepEqual(store.findConfirmMessage(id,"cfm-1"),resolvedConfirm);
  assert.deepEqual(new Set(store.pendingConfirmRequestIds(id)),new Set(["req-other"]));

  // recentMessages and messages({ beforeSeq, limit }) return ascending seq slices.
  const recent = store.recentMessages(id,{ beforeSeq:confirm.seq,limit:3 });
  assert.deepEqual(recent.map(m => m.id),["cloud-2","bot-2","cloud-3"]);
  assert.deepEqual(store.messages(id,{ beforeSeq:confirm.seq,limit:3 }).map(m => m.id),["cloud-2","bot-2","cloud-3"]);

  // Reopened store sees exact same indexed state.
  const reopened = open();
  assert.equal(reopened.lastSeq(id),resolvedConfirm.seq);
  assert.deepEqual(reopened.getMessage(id,"cloud-1"),c1);
  assert.deepEqual(reopened.findConfirmMessage(id,"cfm-1"),resolvedConfirm);
  assert.deepEqual(new Set(reopened.pendingConfirmRequestIds(id)),new Set(["req-other"]));
  assert.deepEqual(reopened.unansweredCloudUserMessages(id),[c3]);

  // close() is idempotent.
  reopened.close();
  reopened.close();
});

test("incremental index handles steady-state zero reads, external append, same-size rewrite, truncate and torn tail", t => {
  const { store,open,root } = fixture(t);
  const id = "p-alpha";
  const logPath = path.join(root,id+".jsonl");

  const m1 = store.append(id,{ id:"m-1",role:"user",text:"alpha-1111" });
  const m2 = store.append(id,{ id:"m-2",role:"bot",text:"bravo-2222",replyTo:"m-1" });

  // Spy on fs.readFileSync and fs.readSync targeting the .jsonl file.
  let logBytesRead = 0;
  let logFullReads = 0;
  const origReadFileSync = fs.readFileSync;
  const origOpenSync = fs.openSync;
  const origReadSync = fs.readSync;
  const origCloseSync = fs.closeSync;
  const watchedFds = new Set();

  fs.readFileSync = function (p,...rest) {
    if (typeof p === "string" && path.resolve(p) === path.resolve(logPath)) {
      logFullReads++;
      const out = origReadFileSync.call(this,p,...rest);
      logBytesRead += Buffer.isBuffer(out) ? out.length : Buffer.byteLength(String(out));
      return out;
    }
    return origReadFileSync.call(this,p,...rest);
  };
  fs.openSync = function (p,...rest) {
    const fd = origOpenSync.call(this,p,...rest);
    if (typeof p === "string" && path.resolve(p) === path.resolve(logPath)) watchedFds.add(fd);
    return fd;
  };
  fs.readSync = function (fd,...rest) {
    const n = origReadSync.call(this,fd,...rest);
    if (watchedFds.has(fd) && n > 0) logBytesRead += n;
    return n;
  };
  fs.closeSync = function (fd,...rest) {
    watchedFds.delete(fd);
    return origCloseSync.call(this,fd,...rest);
  };
  t.after(() => {
    fs.readFileSync = origReadFileSync;
    fs.openSync = origOpenSync;
    fs.readSync = origReadSync;
    fs.closeSync = origCloseSync;
  });

  // 1. Steady-state reads and appends perform ZERO .jsonl reads!
  assert.equal(store.messages(id).length,2);
  assert.equal(store.getMessage(id,"m-1").text,"alpha-1111");
  assert.equal(store.unread(id),1);
  assert.equal(store.lastSeq(id),2);
  const m3 = store.append(id,{ id:"m-3",role:"user",text:"charlie-33" });
  assert.equal(logFullReads,0);
  assert.equal(logBytesRead,0);

  // 2. External append reads ONLY the newly appended tail bytes, never full file.
  const extRow = { id:"m-4",rev:0,seq:4,at:500,role:"bot",from:"cloud",text:"delta-ext!" };
  const extLine = JSON.stringify(extRow)+"\n";
  fs.appendFileSync(logPath,extLine);
  assert.equal(store.getMessage(id,"m-4").text,"delta-ext!");
  assert.equal(logFullReads,0);
  assert.equal(logBytesRead,Buffer.byteLength(extLine));

  // Reset counters and verify subsequent steady-state read does zero reads again.
  logBytesRead = 0;
  logFullReads = 0;
  assert.equal(store.lastSeq(id),4);
  assert.equal(logBytesRead,0);

  // 3. Same-size external rewrite (same byte length, changed content + updated timestamps) rebuilds cleanly.
  const beforeRaw = origReadFileSync.call(fs,logPath,"utf8");
  const afterRaw = beforeRaw.replace("alpha-1111","OMEGA-9999");
  assert.equal(Buffer.byteLength(afterRaw),Buffer.byteLength(beforeRaw));
  const oldStat = fs.statSync(logPath);
  fs.writeFileSync(logPath,afterRaw,{ mode:0o600 });
  // Ensure mtime shifts even on coarse-tick filesystems.
  fs.utimesSync(logPath,new Date(oldStat.atimeMs + 2000),new Date(oldStat.mtimeMs + 2000));
  assert.equal(store.getMessage(id,"m-1").text,"OMEGA-9999");
  assert.equal(logFullReads,1);

  // 4. Torn tail written externally is skipped; completing it later makes it readable incrementally.
  logBytesRead = 0;
  logFullReads = 0;
  const tornPart1 = '{"id":"m-5","rev":0,"seq":5,"at":600,';
  const tornPart2 = '"role":"user","from":"computer","text":"completed-tail"}\n';
  fs.appendFileSync(logPath,tornPart1);
  assert.equal(store.getMessage(id,"m-5"),null);
  assert.equal(logFullReads,0);
  // No change -> zero reads.
  logBytesRead = 0;
  assert.equal(store.lastSeq(id),4);
  assert.equal(logBytesRead,0);
  // Complete the torn tail externally -> incremental read from last valid offset parses m-5!
  fs.appendFileSync(logPath,tornPart2);
  assert.equal(store.getMessage(id,"m-5").text,"completed-tail");
  assert.equal(logFullReads,0);
  assert.equal(logBytesRead,Buffer.byteLength(tornPart1 + tornPart2));

  // 5. External truncation rebuilds cleanly.
  logFullReads = 0;
  fs.writeFileSync(logPath,JSON.stringify(m1)+"\n",{ mode:0o600 });
  assert.deepEqual(store.messages(id).map(m => m.id),[m1.id]);
  assert.equal(store.getMessage(id,"m-2"),null);
  assert.equal(logFullReads,1);

  // 6. Reopened store also stays in sync with zero .jsonl reads.
  logBytesRead = 0;
  logFullReads = 0;
  const reopened = open();
  assert.deepEqual(reopened.messages(id).map(m => m.id),[m1.id]);
  assert.equal(logBytesRead,0);
  assert.equal(logFullReads,0);
  assert.ok(m2 && m3);
});

test("30,000-message bot stays fast (< 25ms target, < 200ms hard guard) with zero .jsonl reads on hot operations", t => {
  const { store,open,root } = fixture(t);
  const id = "p-alpha";
  const logPath = path.join(root,id+".jsonl");

  // Populate 30,000 messages directly into the append-only .jsonl log.
  const lines = [];
  for (let i = 1; i <= 30000; i++) {
    const role = i % 2 === 1 ? "user" : "bot";
    lines.push(JSON.stringify({
      id:`msg-${i}`,
      rev:0,
      seq:i,
      at:100000 + i,
      role,
      from:"computer",
      text:`Message number ${i} with realistic payload text to simulate a long-lived bot history.`,
      ...(role === "bot" ? { requestId:`msg-${i - 1}`,replyTo:`msg-${i - 1}` } : { requestId:`msg-${i}` }),
    }));
  }
  fs.writeFileSync(logPath,lines.join("\n")+"\n",{ mode:0o600 });

  // Initial index build (cold start) + reopen to simulate steady-state server.
  assert.equal(store.lastSeq(id),30000);
  store.close();
  const warm = open();

  let jsonlReads = 0;
  const origReadFileSync = fs.readFileSync;
  const origOpenSync = fs.openSync;
  const origReadSync = fs.readSync;
  const origCloseSync = fs.closeSync;
  const watchedFds = new Set();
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
    fs.readFileSync = origReadFileSync;
    fs.openSync = origOpenSync;
    fs.readSync = origReadSync;
    fs.closeSync = origCloseSync;
  });

  const t0 = performance.now();
  const appended = warm.append(id,{ id:"msg-30001",role:"user",text:"new message",requestId:"msg-30001" });
  const recent = warm.recentMessages(id,{ beforeSeq:appended.seq,limit:20 });
  const fetched = warm.getMessage(id,"msg-30001");
  const pendingIds = warm.pendingConfirmRequestIds(id);
  const unanswered = warm.unansweredCloudUserMessages(id);
  warm.markRead(id,appended.seq);
  const unreadCount = warm.unread(id);
  const elapsedMs = performance.now() - t0;

  assert.equal(appended.seq,30001);
  assert.equal(recent.length,20);
  assert.equal(recent[0].seq,29981);
  assert.equal(recent[19].seq,30000);
  assert.equal(fetched.id,"msg-30001");
  assert.equal([...pendingIds].length,0);
  assert.equal(unanswered.length,0);
  assert.equal(unreadCount,0);
  assert.equal(jsonlReads,0,"hot operations on 30,000-message bot must perform zero .jsonl reads");
  assert.ok(elapsedMs < 200,`expected < 200ms, got ${elapsedMs.toFixed(2)}ms`);
});
