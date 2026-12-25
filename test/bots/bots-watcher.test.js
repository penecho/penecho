require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
test("routing, duplicate transitions, choices and switches",t => {
  const { createBotWatcher } = require("../../modules/bots/watcher.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const project = { id:"a",name:"Alpha" }, notifications = [], events = [];
  store.list([project]);
  const service = { store:{ projects:[project] },eventBus:{ publish:(...args) => events.push(args) } };
  const watcher = createBotWatcher({ store,service,notify:m => notifications.push(m) });
  const notice = (status,front={},extra={}) => watcher.notice({ project,slug:"task",title:"Launch",status,doc:{ front,steps:[],questions:[] },...extra });
  notice("stopped");
  assert.equal(notifications[0].slug,"task"); assert.equal(events.length,0);
  store.append("penecho",{ role:"user" });
  notice("waiting",{}, { question:{ text:"Which?",options:["A","B"] } });
  assert.deepEqual(store.messages("penecho",{after:1})[0].card.options,["A","B"]);
  store.append("p-a",{ role:"user" });
  notice("ready"); notice("ready");
  assert.equal(store.messages("p-a",{after:1}).length,1);
  assert.equal(store.messages("p-a",{after:1})[0].card.type,"ready");
  notice("stopped",{ bot:"penecho" });
  assert.equal(events.at(-1)[1].botId,"penecho");
  store.update("p-a",{ notify:{ stopped:false,routine:false } });
  notice("stopped"); notice("done",{ schedule:"s" });
  assert.equal(events.length,3); assert.equal(notifications.length,4);
});
test("service routes front matter to a named bot and skips an unchanged status",t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const project = { id:"a",name:"Alpha" }, notices = [];
  const service = { store:{ projects:[project] },notifyPerson:m => notices.push(m) };
  const { store } = require("../../modules/bots/http.js").createBots({ directory,service });
  const bot = store.create({ name:"Named",scope:{ kind:"project",projectId:"a" } });
  const md = "---\nbot: "+bot.id+"\nstatus: working\n---\n# Launch\n\n## [x] Work 1\n\nDone\n";
  const notice = require("../../modules/lines/service.js").Service.prototype.botNotice.bind(service);
  for (const previous of [md,md.replace("working","ready")]) notice(project,"launch",previous,"ready");
  assert.equal(notices.length,1);
  assert.equal(store.messages(bot.id)[0].card.line,"launch");
  assert.equal(store.messages("p-a").length,0);
});
// A finished Run's opening, files, questions and next steps go into the chat with the notice.
const RESULT = [
  "The Bots pages are designed and the plan is written; nothing is built yet.",
  "",
  "- [Bots page designs](../../files/launch/bots-pages.html) — nine screens",
  "- [Bots plan](../../docs/bots-plan.md)",
  "- [Outside](../../../secret.txt)",
  "",
  "## Open",
  "",
  "1. Does a default project bot count toward the free 3 once used (assumed: yes)?",
  "2. **Who pays for offline answers on penecho.ai?**",
  "",
  "```",
  "is this code?",
  "```",
  "<!-- penecho: next=\"Extra | Do the extra thing\" -->"
].join("\n");
function reporting(t,result,{ next = "" } = {}) {
  const { createBotWatcher } = require("../../modules/bots/watcher.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const project = { id:"a",name:"Alpha" }, notifications = [];
  store.list([project]);
  store.append("p-a",{ role:"user" });
  const service = { store:{ projects:[project],exists:(_,rel) => rel === "works/launch/work-1.md" },
    stepDetail:(_,slug,step) => "works/"+slug+"/"+step.id+".md",
    detailOf:() => ({ front:{ next },result:{ text:result } }) };
  const watcher = createBotWatcher({ store,service,notify:m => notifications.push(m) });
  const steps = [{ kind:"work",id:"work-1",done:true },{ kind:"work",id:"work-2",done:true,reviewOf:"work-1" }];
  const notice = (status,extra = {}) => watcher.notice({ project,slug:"launch",title:"Bots pages and plan",status,doc:{ front:{},steps,questions:[] },...extra });
  return { notice,notifications,last:() => store.messages("p-a",{ after:1 }).at(-1) };
}
test("a finished Task that asks something reports as waiting, with its result, files and questions",t => {
  const { notice,notifications,last } = reporting(t,RESULT);
  notice("done");
  const { id,text,card } = last();
  assert.equal(text,"The Bots pages are designed and the plan is written; nothing is built yet.");
  assert.equal(card.type,"ready");
  assert.equal(card.work,"work-1");
  assert.deepEqual(card.links,[{ label:"Bots page designs",path:"files/launch/bots-pages.html" },{ label:"Bots plan",path:"docs/bots-plan.md" }]);
  assert.deepEqual(card.asks,["Does a default project bot count toward the free 3 once used (assumed: yes)?","Who pays for offline answers on penecho.ai?"]);
  assert.equal(card.next,undefined);
  assert.equal(notifications[0].title,"Needs your reply");
  assert.match(notifications[0].body,/Does a default project bot/);
  notice("done");
  assert.equal(notifications.length,1);
  assert.equal(last().id,id);
});
test("a finished Task with nothing to ask offers its next steps, and every open question gets its own buttons",t => {
  const { notice,notifications,last } = reporting(t,RESULT.replace(/## Open[\s\S]*```\n/,""),{ next:JSON.stringify([{ label:"Build stage 1",ask:"Build stage 1 of the plan." }]) });
  notice("ready");
  assert.deepEqual(last().card.next,[{ label:"Build stage 1",ask:"Build stage 1 of the plan." },{ label:"Extra",ask:"Do the extra thing" }]);
  assert.equal(last().card.asks,undefined);
  assert.equal(notifications[0].title,"Ready for review");
  notice("waiting",{ doc:{ front:{},steps:[{ kind:"work",id:"work-1",done:true }],
    questions:[{ text:"Which colour?",options:["Blue","Red"] },{ text:"Ship today?",options:["Yes","No"] },{ text:"Old",options:[],ticked:true }] } });
  const { text,card } = last();
  assert.equal(card.type,"needs");
  assert.deepEqual(card.questions,[{ text:"Which colour?",options:["Blue","Red"] },{ text:"Ship today?",options:["Yes","No"] }]);
  assert.deepEqual(card.options,["Blue","Red"]);
  assert.match(text,/^The Bots pages are designed/);
  assert.equal(card.next,undefined);
});
test("a result's opening stops at the first heading or table and never cuts a word",() => {
  const { presentResult } = require("../../modules/bots/present.js");
  const long = Array.from({ length:40 },(_,i) => "Sentence number "+i+" says a little more.").join(" ");
  const shown = presentResult({ text:"Done: five parts.\n\n**In build order:**\n\n| Part | Does |\n|---|---|\n| 1 | x |\n\n## More\n\nShould we go on?" });
  assert.equal(shown.summary,"Done: five parts.");
  assert.deepEqual(shown.asks,["Should we go on?"]);
  const cut = presentResult({ text:long }).summary;
  assert.ok(cut.length <= 700 && cut.endsWith("more.") && long.startsWith(cut));
  assert.deepEqual(presentResult({ text:"See [site](https://example.com/a) and ![shot](shot.png)",base:"works/x" }).links,
    [{ label:"site",url:"https://example.com/a" },{ label:"shot",path:"works/x/shot.png",image:true }]);
});
// Review of Run 21: decisions handed to the person, short Chinese questions, long lists, history reads and broken Markdown.
test("decisions left to the person and short Chinese questions make a finished Task wait for a reply",t => {
  const { presentResult } = require("../../modules/bots/present.js");
  const run1 = "The pages are designed.\n\n## Checked\n\n- All nine screens open.\n\n## Yours to decide\n\n- **Plus numbers:** I assumed unlimited on the computer.\n- **Offline answers:** I assumed they use credits.\n- **Starting Tasks:** I assumed a bot starts them.\n\n## Files\n\n- Not a decision.";
  assert.deepEqual(presentResult({ text:run1 }).asks,["Plus numbers: I assumed unlimited on the computer.","Offline answers: I assumed they use credits.","Starting Tasks: I assumed a bot starts them."]);
  assert.deepEqual(presentResult({ text:"做完了。\n\n选哪个？" }).asks,["选哪个？"]);
  assert.deepEqual(presentResult({ text:"完成。\n\n**待你决定：**\n\n1. 价格按 10 元算\n" }).asks,["价格按 10 元算"]);
  assert.deepEqual(presentResult({ text:"Done.\n\nOk?\n\n- A plain list item." }).asks,[]);
  const { notice,notifications,last } = reporting(t,run1);
  notice("done");
  assert.equal(notifications[0].title,"Needs your reply");
  assert.equal(last().card.asks.length,3);
});
test("every open question reaches the card, and a waiting notice reads no Run history",t => {
  const { createBotWatcher } = require("../../modules/bots/watcher.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const project = { id:"a",name:"Alpha" };
  store.list([project]);
  store.append("p-a",{ role:"user" });
  let reads = 0;
  const service = { store:{ projects:[project],exists:() => (reads++,true) },stepDetail:(_,slug,step) => (reads++,"works/"+slug+"/"+step.id+".md"),
    detailOf:() => (reads++,{ front:{},result:{ text:"" },questions:[] }),
    lineQuestionsState:() => { throw Error("the whole history must not be read for a notice"); } };
  const watcher = createBotWatcher({ store,service,notify() {} });
  const last = () => store.messages("p-a",{ after:1 }).at(-1);
  const five = Array.from({ length:5 },(_,i) => ({ text:"Question "+(i+1)+"?",options:["Yes","No"] }));
  const costs = [];
  for (const runs of [10,100,500]) {
    const steps = Array.from({ length:runs },(_,i) => ({ kind:"work",id:"work-"+(i+1),done:true }));
    reads = 0;
    watcher.notice({ project,slug:"t"+runs,title:"T",status:"waiting",doc:{ front:{},steps,questions:[] },questions:five });
    costs.push(reads);
    assert.equal(last().card.questions.length,5);
    assert.equal(last().card.more,undefined);
    // With nothing handed over and nothing in memory, one Run file is looked at, not all of them.
    reads = 0;
    watcher.notice({ project,slug:"u"+runs,title:"U",status:"waiting",doc:{ front:{},steps,questions:[] } });
    costs.push(reads);
  }
  assert.ok(costs.every(n => n === costs[0] || n === costs[1]) && Math.max(...costs) <= 12,"reads per notice: "+costs);
  watcher.notice({ project,slug:"many",title:"Many",status:"waiting",doc:{ front:{},steps:[{ kind:"work",id:"work-1",done:true }],questions:[] },
    questions:Array.from({ length:23 },(_,i) => ({ text:"Q"+i+"?",options:[] })) });
  assert.equal(last().card.questions.length,20);
  assert.equal(last().card.more,3);
});
test("a running agent's questions and approvals reach the bot at once, but not from a sub-Line or a secret",t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const { Service } = require("../../modules/lines/service.js");
  const project = { id:"a",name:"Alpha" }, notices = [];
  let md = "---\nstatus: working\n---\n# Launch\n\n## [x] Work 1\n\nDone\n\n## [ ] Work 2\n\nGoing\n", sub = false, personal = false;
  const service = { store:{ projects:[project] },notifyPerson:m => notices.push(m),readDoc:() => md,isOrchOwnedSubLine:() => sub,
    personalOn:() => personal,personalTakes:Service.prototype.personalTakes,botAsked:Service.prototype.botAsked,
    syncRunAsking:Service.prototype.syncRunAsking,keepNote() {},sync() {},personalLive() {},activity:{ patch() {} } };
  const { store } = require("../../modules/bots/http.js").createBots({ directory,service });
  store.append("p-a",{ role:"user" });
  const run = { stepId:"work-2",agent:"claude" };
  const ask = (id,extra = {}) => Service.prototype.addPendingRequest.call(service,project,"launch",run,{ id,requestType:"question",
    questions:[{ id:"q1",text:"Which colour?",options:["Blue","Red"] },{ id:"q2",text:"Ship today?",options:["Yes","No"] }],...extra });
  ask("r1");
  assert.equal(run.asking.questions.length,2);
  const { text,card } = store.messages("p-a",{ after:1 }).at(-1);
  assert.equal(text,"Which colour?");
  assert.deepEqual({ type:card.type,work:card.work,requestId:card.requestId,line:card.line,key:card.key },{ type:"needs",work:"work-2",requestId:"r1",line:"launch",key:"a/launch/req:work-2:r1" });
  assert.deepEqual(card.questions,[{ text:"Which colour?",options:["Blue","Red"] },{ text:"Ship today?",options:["Yes","No"] }]);
  assert.equal(notices.at(-1).title,"Needs your reply");
  // An approval request notifies as a needs card with card.confirm and a req: key.
  ask("r2",{
    requestType:"approval",
    toolName:"Bash",
    toolInput:"npm test",
    questions:[{ id:"approve-r2",text:"Allow Bash: npm test",options:["Allow","Deny"],optionValues:["allow","deny"] }],
  });
  const apprMsg = store.messages("p-a",{ after:1 }).at(-1);
  assert.equal(apprMsg.card.type,"needs");
  assert.equal(apprMsg.card.key,"a/launch/req:work-2:r2");
  assert.equal(apprMsg.card.requestId,"r2");
  assert.deepEqual(apprMsg.card.confirm,{ toolName:"Bash",detail:"npm test",options:["Allow","Deny"],values:["allow","deny"] });
  assert.equal(apprMsg.card.questions,undefined);
  const count = () => store.messages("p-a",{ after:1 }).length, before = count();
  ask("r2s",{ requestType:"approval",isSecret:true,toolName:"Bash",toolInput:"secret" });
  ask("r3",{ isSecret:true });
  ask("r4",{ questions:[{ id:"k",text:"API key?",isSecret:true }] });
  sub = true; ask("r5"); sub = false;
  md = md.replace("status: working","status: working\norchestrated by: parent"); ask("r6"); md = md.replace("orchestrated by: parent\n","");
  // The Personal agent decides first when it is on; the bot speaks only if it leaves the question to the person.
  personal = true; ask("r7"); personal = false;
  assert.equal(count(),before);
  ask("r8",{ questions:[{ id:"q9",text:"A new one?",options:["Yes","No"] }] });
  assert.equal(count(),before+1);
  for (const req of run.pendingRequests.values()) clearTimeout(req.timer);
});
test("non-human waiting (model retry, Not sent, Out of credits) never notifies the bot",async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const F = require("../../modules/projects/format.js");
  const { Service } = require("../../modules/lines/service.js");
  const WorkflowRun = require("../../modules/workflows/workflow-run.js");
  const project = { id:"a",name:"Alpha" }, notices = [];
  const futureRetry = new Date(Date.now() + 600_000).toISOString();
  const docs = {
    "wf-retry":`---\nstatus: working\nworkflow: demo@1\nworkflow run: 1\nworkflow state: waiting\nworkflow retry: ${futureRetry}\n---\n# Retry task\n\n## [x] Work 1\n\nDone\n`,
    "not-sent":`---\nstatus: working\n---\n# Draft task\n\n## [x] Work 1\n\nDone\n`,
    "credits":`---\nstatus: working\n---\n# Credits task\n\n## [x] Work 1\n\nDone\n`,
  };
  const service = {
    store:{ projects:[project],exists:() => false },
    workflows:{ getRules:() => ({ enabled:true }),get:() => null },
    stepDetail:() => "",
    key:(p,s) => `${p.id}/${s}`,
    ownerLost:() => false,
    readDoc:(_,slug) => docs[slug],
    writeDoc:(_,slug,md) => { docs[slug] = md; },
    sync() {},
    notifyPerson:m => notices.push(m),
    botNotice:Service.prototype.botNotice,
  };
  const { store } = require("../../modules/bots/http.js").createBots({ directory,service });
  store.append("p-a",{ role:"user" });
  t.after(() => WorkflowRun.clearRetryTimer(service,project,"wf-retry"));
  // 1. workflow-run.js retry path ("Waiting for an available model")
  const handled = await WorkflowRun.due(service,project,"wf-retry",F.parseLine(docs["wf-retry"]));
  assert.equal(handled,true);
  const wfDoc = F.parseLine(docs["wf-retry"]);
  assert.equal(wfDoc.status,"waiting");
  assert.match(wfDoc.front.why,/Waiting for an available model/);
  // 2. Not sent via setStatus
  await Service.prototype.setStatus.call(service,project,"not-sent","waiting",{ why:F.NOT_SENT });
  assert.equal(F.parseLine(docs["not-sent"]).status,"waiting");
  // 3. Out of credits via setStatus
  await Service.prototype.setStatus.call(service,project,"credits","waiting",{ why:"Out of credits" });
  assert.equal(F.parseLine(docs["credits"]).status,"waiting");
  assert.equal(store.messages("p-a",{ after:1 }).length,0);
  assert.equal(notices.length,0);
});
test("Run-end waiting branch notifies the bot with metaQuestions/waiting/step and reads no Run file",async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const F = require("../../modules/projects/format.js");
  const { Service } = require("../../modules/lines/service.js");
  const project = { id:"a",name:"Alpha" }, notices = [];
  const docs = {
    "ask-free":"---\nstatus: working\n---\n# Grill test\n\n## [ ] Work 1 · @claude\n\nRunning\n",
    "ask-opts":"---\nstatus: working\n---\n# Choice test\n\n## [ ] Work 1 · @claude\n\nRunning\n",
    "wait-tag":"---\nstatus: working\n---\n# Wait tag test\n\n## [ ] Work 1 · @claude\n\nRunning\n",
    "grill-step":"---\nstatus: working\n---\n# Grill step test\n\n## [ ] Grill me · @claude · wait\n\nRunning\n",
  };
  let detailReads = 0;
  const service = {
    store:{ projects:[project],exists:() => false },
    runs:new Map(),
    lanes:new Map(),
    oauthRetried:new Set(),
    notFoundRetried:new Set(),
    restarted:new Set(),
    pictureRetried:new Set(),
    key:(p,s) => `${p.id}/${s}`,
    ownerLost:() => false,
    dropRun() {},
    endModelRun() {},
    isStaleLaunch:() => false,
    finishTokens() {},
    takeMeta:Service.prototype.takeMeta,
    nameLine() {},
    activity:{ closeOpen() {} },
    conversations:{ caughtUp() {} },
    agents:{},
    worktreeFor:() => "",
    followAgentBranch:async () => [],
    makePictures:async () => [],
    layoutChecksFor:() => [],
    lineBackgroundCanvases:() => [],
    closeDetail:async () => true,
    madeIn:() => ({}),
    readDoc:(_,slug) => docs[slug],
    writeDoc:(_,slug,md) => { docs[slug] = md; },
    stampUntaggedLineQuestions() {},
    sync() {},
    personalEnd() {},
    notifyPerson:m => notices.push(m),
    botNotice:Service.prototype.botNotice,
    stepDetail:() => { detailReads++; return "works/x/work-1.md"; },
    detailOf:() => { detailReads++; throw new Error("Run-end waiting notice must not read Run files"); },
  };
  const { store } = require("../../modules/bots/http.js").createBots({ directory,service });
  store.append("p-a",{ role:"user" });
  const finish = (slug,said,stepId = "work-1") => Service.prototype.endRunSteps.call(service,project,slug,{
    stepId,agent:"claude",launchId:"l1",buffer:"",said,started:Date.now() - 1000,
  },0);

  // 1. Free-text ask tag (no options)
  await finish("ask-free",'请先确认一下。\n<!-- penecho: ask="请发送一条任意内容的测试消息" -->');
  let msg = store.messages("p-a",{ after:1 }).at(-1);
  assert.equal(msg.card.type,"needs");
  assert.deepEqual(msg.card.questions,[{ text:"请发送一条任意内容的测试消息",options:[] }]);
  assert.equal(msg.card.key,"a/ask-free/q:__waiting__");
  assert.equal(detailReads,0);

  // 2. Ask tag with options
  await finish("ask-opts",'请选择数据库。\n<!-- penecho: ask="Pick a database? | Postgres | SQLite" -->');
  msg = store.messages("p-a",{ after:1 }).at(-1);
  assert.equal(msg.card.type,"needs");
  assert.deepEqual(msg.card.questions,[{ text:"Pick a database?",options:["Postgres","SQLite"] }]);
  assert.equal(msg.card.key,`a/ask-opts/q:work:work-1:${F.hashText("Pick a database?")}`);
  assert.equal(detailReads,0);

  // 3. Waiting tag without ask tag
  await finish("wait-tag",'草稿已完成。\n<!-- penecho: waiting="Need your review before publishing" -->');
  msg = store.messages("p-a",{ after:1 }).at(-1);
  assert.equal(msg.card.type,"needs");
  assert.deepEqual(msg.card.questions,[{ text:"Need your review before publishing",options:[] }]);
  assert.equal(msg.card.key,"a/wait-tag/q:__waiting__");
  assert.equal(detailReads,0);

  // 4. Grill step with wait marker and no ask tag
  const grillStep = F.parseLine(docs["grill-step"]).steps.find(s => !s.done);
  await finish("grill-step","All questions covered.",grillStep.id);
  msg = store.messages("p-a",{ after:1 }).at(-1);
  assert.equal(msg.card.type,"needs");
  assert.equal(msg.card.key,`a/grill-step/step:${grillStep.id}`);
  assert.equal(detailReads,0);
});
test("act approve guards against stale step id with 409 STALE_STEP without modifying the file",async () => {
  const F = require("../../modules/projects/format.js");
  const { Service } = require("../../modules/lines/service.js");
  const project = { id:"a",name:"Alpha" };
  const initialMd = "---\nstatus: waiting\nwhy: Your answer\n---\n# Grill task\n\n## [ ] Work 1 · @claude · wait\n\nQuestions\n";
  assert.equal(F.parseLine(initialMd).steps.find(s => !s.done).id,"work-1");
  let md = initialMd, writes = 0, nextCalls = 0;
  const service = {
    store:{ exists:() => false },
    notes:new Map(),
    key:(p,s) => `${p.id}/${s}`,
    isLine:() => true,
    readDoc:() => md,
    writeDoc:(_,__,nextMd) => { writes++; md = nextMd; },
    sync() {},
    next:async () => { nextCalls++; },
  };
  await assert.rejects(
    () => Service.prototype.act.call(service,project,"grill-task","approve",{ step:"work-9" }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(writes,0);
  assert.equal(md,initialMd);
  assert.equal(nextCalls,0);

  // Passing the matching first unfinished step id succeeds.
  await Service.prototype.act.call(service,project,"grill-task","approve",{ step:"work-1" });
  assert.equal(writes,1);
  assert.equal(nextCalls,1);

  // Repeating the same step id after it is already done rejects with 409 STALE_STEP and leaves file unchanged.
  const afterApproveMd = md;
  await assert.rejects(
    () => Service.prototype.act.call(service,project,"grill-task","approve",{ step:"work-1" }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(writes,1);
  assert.equal(md,afterApproveMd);

  // Omitting body.step keeps backwards-compatible behavior.
  md = initialMd; writes = 0; nextCalls = 0;
  await Service.prototype.act.call(service,project,"grill-task","approve",{});
  assert.equal(writes,1);
  assert.equal(nextCalls,1);
});
test("a huge result full of unclosed links is read in a few milliseconds",() => {
  const { presentResult } = require("../../modules/bots/present.js");
  const shapes = [n => "[a](".repeat(n/4),n => "[".repeat(n),n => "](".repeat(n/2),n => "[a]( ".repeat(n/5),n => "[a](<".repeat(n/5),
    n => "[a](b \"".repeat(n/7),n => ("[a](b\n").repeat(n/6),n => ("[".repeat(60)+"\n").repeat(n/61),n => "Is it? ".repeat(n/7)];
  for (const shape of shapes) for (const n of [30000,300000]) {
    const text = "Opening line.\n\n"+shape(n)+"\n\n[Plan](plan.md)", start = process.hrtime.bigint();
    const shown = presentResult({ text,base:"works/x" });
    const ms = Number(process.hrtime.bigint()-start)/1e6;
    assert.ok(ms < 200,shape(8)+" × "+n+" took "+ms.toFixed(1)+" ms");
    assert.match(shown.summary,/^Opening line\./);
  }
  assert.deepEqual(presentResult({ text:"See [a [b](x.md), [t](t.md \"Title\"), [s](<my file.md>), [p](a_(1).md) and \\[no](no.md)",base:"w" }).links.map(l => l.path),
    ["w/x.md","w/t.md","w/my file.md","w/a_(1).md"]);
});
test("watcher invokes onNotice for status notices, muted bots, and live botAsked requests",t => {
  const { createBotWatcher } = require("../../modules/bots/watcher.js");
  const { Service } = require("../../modules/lines/service.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-notice-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const store = require("../../modules/bots/store.js").createBotStore({ directory });
  const project = { id:"a",name:"Alpha" };
  store.list([project]);
  const observed = [];
  const md = "---\nstatus: working\n---\n# Launch\n\n## [ ] Work 1\n\nGoing\n";
  const service = {
    store:{ projects:[project] },
    eventBus:{ publish() {} },
    readDoc:() => md,
    isOrchOwnedSubLine:() => false,
    personalOn:() => false,
    personalTakes:Service.prototype.personalTakes,
    botAsked:Service.prototype.botAsked,
    syncRunAsking:Service.prototype.syncRunAsking,
    keepNote() {},
    sync() {},
    personalLive() {},
    activity:{ patch() {} },
  };
  let msgsAtCallback = -1;
  service.botWatcher = createBotWatcher({
    store,
    service,
    notify() {},
    onNotice(info) {
      msgsAtCallback = store.messages("p-a").length;
      observed.push({ projectId:info.project.id,slug:info.slug,msgsAtCallback });
    },
  });

  // 1. Live botAsked question while line is still "working" and no default bot is started yet.
  const run = { stepId:"work-1",agent:"claude" };
  Service.prototype.addPendingRequest.call(service,project,"launch",run,{
    id:"req-live-1",
    requestType:"question",
    questions:[{ id:"q1",text:"Continue?",options:["Yes","No"] }],
  });
  assert.equal(observed.length,1);
  assert.deepEqual(observed[0],{ projectId:"a",slug:"launch",msgsAtCallback:0 });

  // 2. When p-a is started, watcher appends to store before firing onNotice (so monitors can dedup).
  store.append("p-a",{ role:"user",text:"hi" });
  Service.prototype.addPendingRequest.call(service,project,"launch",run,{
    id:"req-live-2",
    requestType:"approval",
    toolName:"Bash",
    toolInput:"npm test",
    questions:[{ id:"approve-2",text:"Allow Bash: npm test",options:["Allow","Deny"],optionValues:["allow","deny"] }],
  });
  assert.equal(observed.length,2);
  assert.equal(observed[1].projectId,"a");
  assert.equal(observed[1].slug,"launch");
  assert.equal(observed[1].msgsAtCallback,2);

  // 3. Even when default bot mutes needs notifications, onNotice still fires for external monitors.
  store.update("p-a",{ notify:{ needs:false } });
  service.botWatcher.notice({ project,slug:"muted-task",status:"waiting",title:"Muted",doc:{ front:{},steps:[],questions:[{ text:"Wait?" }] } });
  assert.equal(observed.length,3);
  assert.deepEqual(observed[2],{ projectId:"a",slug:"muted-task",msgsAtCallback:2 });

  for (const req of run.pendingRequests.values()) clearTimeout(req.timer);
});

test("service.botAsked routes through watcher to monitors.onNotice and immediately alerts a custom monitoring bot",async t => {
  const { createBots } = require("../../modules/bots/http.js");
  const { Service } = require("../../modules/lines/service.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-monitor-live-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const project = { id:"a",name:"Alpha" };
  const md = "---\nstatus: working\n---\n# Launch\n\n## [ ] Work 1\n\nGoing\n";
  const line = { id:"launch",slug:"launch",code:"PE-2644",title:"Launch",status:"working",stations:[{ id:"work-1",kind:"work",state:"active" }] };
  const run = { stepId:"work-1",agent:"claude",pendingRequests:new Map() };
  const notices = [];
  const service = {
    store:{ projects:[project],directory,isDeleted:() => false },
    eventBus:{ publish() {},onLineChange:() => () => {} },
    buildSingleLineFast:(p,ref) => p.id === "a" && (ref === "launch" || ref === "PE-2644") ? { line } : null,
    cachedStateAsync:async () => ({ state:{ lines:[line],backlog:[],landed:[] } }),
    heldWorks:(p,slug) => p.id === "a" && slug === "launch" ? [run] : [],
    parsedDocIfThere:() => null,
    readDoc:() => md,
    isOrchOwnedSubLine:() => false,
    personalOn:() => false,
    personalTakes:Service.prototype.personalTakes,
    botAsked:Service.prototype.botAsked,
    syncRunAsking:Service.prototype.syncRunAsking,
    notifyPerson:m => notices.push(m),
    keepNote() {},
    sync() {},
    personalLive() {},
    activity:{ patch() {} },
  };
  const api = createBots({ directory,service });
  t.after(() => {
    api.close?.();
    for (const req of run.pendingRequests.values()) clearTimeout(req.timer);
  });

  // Custom bot PenEcho2 monitors PE-2644 (not the bot that created the task).
  const penEcho2 = api.store.create({ name:"PenEcho2",scope:{ kind:"all" } });
  await service.botMonitors.create(penEcho2,{ lines:["PE-2644"],minutes:2,lang:"zh" },{ projects:[project] });
  assert.equal(api.store.messages(penEcho2.id).length,0);

  // Running agent asks a live question while line status remains "working".
  Service.prototype.addPendingRequest.call(service,project,"launch",run,{
    id:"req-live-monitor-1",
    requestType:"question",
    questions:[{ id:"q1",text:"要继续发布吗？",options:["继续","取消"] }],
  });

  // Wait briefly past debounceMs (50ms) for monitor blocker alert in PenEcho2's chat.
  let msgs = [];
  for (let i = 0; i < 40; i++) {
    msgs = api.store.messages(penEcho2.id);
    if (msgs.length) break;
    await new Promise(r => setTimeout(r,20));
  }
  assert.equal(msgs.length,1);
  assert.equal(msgs[0].role,"notice");
  assert.match(msgs[0].text,/PE-2644/);
  assert.match(msgs[0].text,/要继续发布吗？/);
});

test("slug-only subtask (orchestrated by slug without orchestrated by) never leaks botNotice, endRunSteps, or botAsked notifications",async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"watcher-subtask-slug-"));
  t.after(() => fs.rmSync(directory,{ recursive:true,force:true }));
  const { Service } = require("../../modules/lines/service.js");
  const project = { id:"a",name:"Alpha" }, notices = [];
  const docs = {
    "sub-direct":"---\nstatus: working\norchestrated by slug: parent-task\n---\n# Subtask\n\n## [ ] Work 1 · @claude\n\nRunning\n",
    "sub-run-end":"---\nstatus: working\norchestrated by slug: parent-task\n---\n# Subtask Run End\n\n## [ ] Work 1 · @claude\n\nRunning\n",
    "sub-asked":"---\nstatus: working\norchestrated by slug: parent-task\n---\n# Subtask Asked\n\n## [ ] Work 1 · @claude\n\nRunning\n",
  };
  const service = {
    store:{ projects:[project],exists:() => false },
    runs:new Map(),
    lanes:new Map(),
    oauthRetried:new Set(),
    notFoundRetried:new Set(),
    restarted:new Set(),
    pictureRetried:new Set(),
    key:(p,s) => `${p.id}/${s}`,
    ownerLost:() => false,
    dropRun() {},
    endModelRun() {},
    isStaleLaunch:() => false,
    finishTokens() {},
    takeMeta:Service.prototype.takeMeta,
    nameLine() {},
    activity:{ closeOpen() {},patch() {} },
    conversations:{ caughtUp() {} },
    agents:{},
    worktreeFor:() => "",
    followAgentBranch:async () => [],
    makePictures:async () => [],
    layoutChecksFor:() => [],
    lineBackgroundCanvases:() => [],
    closeDetail:async () => true,
    madeIn:() => ({}),
    readDoc:(_,slug) => docs[slug],
    writeDoc:(_,slug,md) => { docs[slug] = md; },
    stampUntaggedLineQuestions() {},
    sync() {},
    personalEnd() {},
    personalOn:() => false,
    personalTakes:Service.prototype.personalTakes,
    personalLive() {},
    keepNote() {},
    isOrchOwnedSubLine:() => false,
    notifyPerson:m => notices.push(m),
    botNotice:Service.prototype.botNotice,
    botAsked:Service.prototype.botAsked,
    syncRunAsking:Service.prototype.syncRunAsking,
  };
  const { store } = require("../../modules/bots/http.js").createBots({ directory,service });
  store.append("p-a",{ role:"user" });

  // 1. Direct botNotice for slug-only subtask must be suppressed.
  service.botNotice(project,"sub-direct",docs["sub-direct"],"waiting",{
    why:"Need your reply",
    questions:[{ id:"__waiting__",text:"Need your reply",options:[] }],
  });
  service.botNotice(project,"sub-direct",docs["sub-direct"],"done");

  // 2. Run-end waiting transition on slug-only subtask must be suppressed.
  await Service.prototype.endRunSteps.call(service,project,"sub-run-end",{
    stepId:"work-1",agent:"claude",launchId:"l1",buffer:"",
    said:'Need confirmation.\n<!-- penecho: ask="Proceed with subtask?" -->',
    started:Date.now() - 1000,
  },0);

  // 3. Live question and approval via botAsked on slug-only subtask must be suppressed (even when isOrchOwnedSubLine returns false).
  const run = { stepId:"work-1",agent:"claude" };
  Service.prototype.addPendingRequest.call(service,project,"sub-asked",run,{
    id:"req-sub-q",
    requestType:"question",
    questions:[{ id:"q1",text:"Subtask question?",options:["Yes","No"] }],
  });
  Service.prototype.addPendingRequest.call(service,project,"sub-asked",run,{
    id:"req-sub-a",
    requestType:"approval",
    toolName:"Bash",
    toolInput:"ls",
    questions:[{ id:"approve-sub",text:"Allow Bash: ls",options:["Allow","Deny"],optionValues:["allow","deny"] }],
  });
  for (const req of run.pendingRequests.values()) clearTimeout(req.timer);

  assert.equal(store.messages("p-a",{ after:1 }).length,0);
  assert.equal(notices.length,0);
});

test("stepRevision digests step id and content deterministically",() => {
  const { stepRevision } = require("../../modules/bots/step-revision.js");
  assert.equal(stepRevision(null),"");
  assert.equal(stepRevision(undefined),"");

  const base = {
    id:"prototype-1",kind:"prototype",label:"Prototype",wait:true,
    why:"You asked to see this first",out:"Design v1",text:"Design v1",
    took:"1 min",when:"1 min",startedAt:1000,endedAt:2000,
    detail:"works/demo/prototype-1.md",questionRev:"qrev-1",
    files:[{ name:"spec",path:"files/demo/spec.md" }],
    pictures:[{ title:"Shot",path:"files/demo/shot.png" }],
    outputs:[{ kind:"page",path:"files/demo/v1.html",title:"Proto v1" }],
  };
  const revBase = stepRevision(base);
  assert.match(revBase,/^[a-f0-9]{16}$/);
  assert.equal(stepRevision({ ...base }),revBase);

  assert.notEqual(stepRevision({ ...base,id:"prototype-2" }),revBase);
  assert.notEqual(stepRevision({ ...base,out:"Design v2" }),revBase);
  assert.notEqual(stepRevision({ ...base,text:"Design v2" }),revBase);
  assert.notEqual(stepRevision({ ...base,why:"Updated review note" }),revBase);
  assert.notEqual(stepRevision({ ...base,endedAt:3000 }),revBase);
  assert.notEqual(stepRevision({ ...base,outputs:[{ kind:"page",path:"files/demo/v2.html",title:"Proto v2" }] }),revBase);
  assert.notEqual(stepRevision({ ...base,questionRev:"qrev-2" }),revBase);
});

test("act approve rechecks authoritative station content revision and rejects changed steps with 409 STALE_STEP",async t => {
  const { Service } = require("../../modules/lines/service.js");
  const { stepRevision } = require("../../modules/bots/step-revision.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"approve-step-rev-"));
  const stateDir = path.join(root,"state");
  const docsPath = path.join(root,"docs");
  fs.mkdirSync(stateDir,{ recursive:true });
  fs.mkdirSync(docsPath,{ recursive:true });
  const agents = { available:() => [{ id:"claude",available:true }],get:id => ({ id,available:true }) };
  const service = new Service({ directory:stateDir,agents,autoWatch:false });
  t.after(() => {
    try { service.close?.(); } catch {}
    fs.rmSync(root,{ recursive:true,force:true });
  });
  const project = service.store.create({ name:"Alpha",docsPath });
  let nextCalls = 0;
  service.next = async () => { nextCalls++; };

  const slug = "proto-rev-task";
  const lineRel = `lines/${slug}.md`;
  const detailRel = `works/${slug}/prototype.md`;
  const makeMd = (outText,whyText = "You asked to see this first",status = "waiting") => [
    "---",
    "id: PE-901",
    `status: ${status}`,
    `why: ${whyText}`,
    "---",
    "# Prototype review",
    "",
    "## Ask · 2026-12-20 10:00",
    "",
    "Build a clickable prototype.",
    "",
    "## [ ] Prototype · @claude · 1 min · wait",
    "",
    outText,
    "",
    `[Details](../${detailRel})`,
    "",
  ].join("\n");
  const makeDetail = (endedAt,outLink = "") => [
    "---",
    `line: ../../${lineRel}`,
    "step: Prototype",
    "who: \"@claude\"",
    "started at: 2026-12-20T10:00:00.000Z",
    `ended at: ${endedAt}`,
    "took: 1 min",
    "---",
    "",
    "# Prototype: Prototype review",
    "",
    "## Result",
    "",
    "<!-- result: the agent's last message -->",
    `Ready.${outLink ? ` ${outLink}` : ""}`,
    "<!-- /result -->",
    "",
  ].join("\n");

  service.store.writeText(project,lineRel,makeMd("Design v1"));
  service.store.writeText(project,detailRel,makeDetail("2026-12-20T10:01:00.000Z"));

  // Compute rev from the cached state projection (the exact same station projection B uses).
  const stateV1 = await service.cachedStateAsync(project);
  const lineV1 = stateV1.state.lines.find(l => l.slug === slug);
  const stationV1 = lineV1.stations.find(s => s.kind === "prototype");
  assert.ok(stationV1);
  const stepId = stationV1.id;
  assert.equal(stationV1.state,"wait");
  assert.equal(stationV1.out,"Design v1");
  const revV1 = stepRevision(stationV1);
  assert.ok(revV1);

  // 1. Old raw step id as rev (the pre-fix P1 bug) must fail with 409 STALE_STEP.
  const beforeLegacy = service.readDoc(project,slug);
  await assert.rejects(
    () => service.act(project,slug,"approve",{ step:stepId,rev:stepId }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(service.readDoc(project,slug),beforeLegacy);
  assert.equal(nextCalls,0);

  // 2. Content changes on disk from Design v1 -> Design v2 while cache still holds v1:
  //    submitting revV1 must fail with 409 STALE_STEP and leave the file unchanged.
  const mdV2 = makeMd("Design v2");
  service.store.writeText(project,lineRel,mdV2);
  await assert.rejects(
    () => service.act(project,slug,"approve",{ step:stepId,rev:revV1 }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(service.readDoc(project,slug),mdV2);
  assert.equal(nextCalls,0);

  // 3. Recomputing rev from updated projection matches Design v2; then mutating only the detail file's endedAt invalidates it.
  const stateV2 = await service.cachedStateAsync(project);
  const stationV2 = stateV2.state.lines.find(l => l.slug === slug).stations.find(s => s.id === stepId);
  const revV2 = stepRevision(stationV2);
  assert.notEqual(revV2,revV1);

  service.store.writeText(project,detailRel,makeDetail("2026-12-20T10:05:00.000Z"));
  await assert.rejects(
    () => service.act(project,slug,"approve",{ step:stepId,rev:revV2 }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(service.readDoc(project,slug),mdV2);
  assert.equal(nextCalls,0);

  // 4. Changing frontmatter why or status away from waiting invalidates approval even with matching step id.
  const stateV3 = await service.cachedStateAsync(project);
  const stationV3 = stateV3.state.lines.find(l => l.slug === slug).stations.find(s => s.id === stepId);
  const revV3 = stepRevision(stationV3);
  assert.notEqual(revV3,revV2);

  const whyChangedMd = makeMd("Design v2","Review updated prototype v2","waiting");
  service.store.writeText(project,lineRel,whyChangedMd);
  await assert.rejects(
    () => service.act(project,slug,"approve",{ step:stepId,rev:revV3 }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(service.readDoc(project,slug),whyChangedMd);
  assert.equal(nextCalls,0);

  const workingMd = makeMd("Design v2","You asked to see this first","working");
  service.store.writeText(project,lineRel,workingMd);
  await assert.rejects(
    () => service.act(project,slug,"approve",{ step:stepId,rev:revV3 }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(service.readDoc(project,slug),workingMd);
  assert.equal(nextCalls,0);

  // 5. Restoring waiting state and submitting matching revV3 succeeds and closes the step.
  service.store.writeText(project,lineRel,mdV2);
  await service.act(project,slug,"approve",{ step:stepId,rev:revV3 });
  assert.equal(nextCalls,1);
  const afterApprove = service.readDoc(project,slug);
  assert.match(afterApprove,/## \[x\] Prototype/);
  assert.match(afterApprove,/status: working/);

  // An edit between validation and persistence must survive the click.
  service.store.writeText(project,lineRel,mdV2);
  const write = service.writeDoc.bind(service);
  const mdV4 = makeMd("Design v4");
  service.writeDoc = (...args) => {
    service.store.writeText(project,lineRel,mdV4);
    return write(...args);
  };
  await assert.rejects(
    () => service.act(project,slug,"approve",{ step:stepId,rev:revV3 }),
    { code:"STALE_STEP",status:409 }
  );
  assert.equal(service.readDoc(project,slug),mdV4);
  assert.equal(nextCalls,1);
});
