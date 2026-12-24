"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const F = require("../../modules/projects/format.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createLineGrouping } = require("../../modules/lines/line-grouping.js");

function makeTmpDir(prefix) {
  const base = path.join(__dirname, "../../.tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  return fs.mkdtempSync(path.join(base, prefix));
}

function fakeAgents() {
  return {
    available:() => [{ id:"fake", name:"Fake", available:true, runs:true, answers:true }],
    get:id => ({ id, name:"Fake", available:true, runs:true, answers:true }),
    nameOf:() => "Fake",
    command:() => ({ command:process.execPath, args:["-e", "process.stdout.write('Done.\\n')"], cwd:process.cwd() }),
    listLevels:async () => null,
    whenUpdated:async () => null,
    desktop:() => null,
    appOnly:() => null,
    terminal:() => "",
  };
}

async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

test("LINE_STATUS, format.js statusBlock, and line-grouping never treat sub-Line questions as Needs you", () => {
  const sub = {
    id:"sub-1",
    status:"waiting",
    orchOwned:true,
    asksYou:true, // even if an older server payload carried asksYou
    questions:[{ id:"q1", text:"Restore the 499 deleted test files before implementing?", options:["Yes, restore them first", "No, they were removed on purpose"] }],
    asking:{ kind:"topic", agent:"claude", questions:[{ text:"Restore the 499 deleted test files before implementing?", options:["Yes, restore them first", "No, they were removed on purpose"] }] },
    stations:[{ id:"ask-1", kind:"ask", byOrch:true, text:"Discuss architecture" }, { id:"work-1", kind:"work", state:"wait", agent:"claude" }],
  };
  assert.equal(LINE_STATUS.orchOwned(sub), true);
  assert.equal(LINE_STATUS.lineNeedsYou(sub), false);
  assert.equal(LINE_STATUS.orchAnswers(sub), true);
  assert.equal(LINE_STATUS.shownState(sub), "working");
  assert.equal(LINE_STATUS.toReview(sub), false);

  const regular = { ...sub, id:"reg-1", orchOwned:false };
  assert.equal(LINE_STATUS.lineNeedsYou(regular), true);
  assert.equal(LINE_STATUS.orchAnswers(regular), false);
  assert.equal(LINE_STATUS.shownState(regular), "wait");

  const subDoc = F.parseLine([
    "---",
    "id: PE-1826",
    "status: waiting",
    "orchestrated by: PE-1792",
    "orchestrated by slug: parent-line",
    "why: Restore the 499 deleted test files before implementing?",
    "---",
    "",
    "# Sub Line",
    "",
    "## Ask · 2026-12-09 07:53",
    "",
    "Discuss architecture",
  ].join("\n"));
  const block = F.statusBlock(subDoc, "main");
  assert.match(block, /is waiting on parent/);
  assert.doesNotMatch(block, /needs you/i);

  const grouping = createLineGrouping();
  const ap = grouping.projectAutopilotSummary("proj-1", [
    { ...sub, title:"Architecture Discussion", questions:1, summary:"Restore deleted files?" },
  ]);
  assert.equal(ap.waiting.length, 0, "sub-Line question never appears in Needs your decision");
  assert.equal(ap.ready.length, 0, "sub-Line never appears in Ready for you");
  assert.equal(ap.running.length, 1);
  assert.match(ap.running[0].sub, /^Waiting on parent (?:Task|Line)$/);
  assert.equal(ap.recentTasks[0].sub, "Restore deleted files?");
});

test("server routes ALL sub-Line questions (including Always-yours) to parent, wakes idle parent, blocks direct user answer/dismiss/steer, and skips Personal agent", async t => {
  const root = makeTmpDir("sub-line-parent-q-");
  const stateDir = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  const lines = createProjectLines({ directory:stateDir, agents:fakeAgents(), autoWatch:false });
  t.after(() => { try { lines.close(); } catch {} fs.rmSync(root, { recursive:true, force:true }); });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"PenEcho", docsPath });
  const fast = service.presets.add({ name:"Fake", agent:"fake" });

  const session = await orchestrator.start(project, { goal:"Design local matching", preset:fast.id });
  await until(() => F.parseLine(service.readDoc(project, session.line)).status === "done" && !service.runs.size, "parent finished");

  // Create TWO sub-Lines:
  // (1) "sub-restore": the exact screenshot question ("Restore the 499 deleted test files before implementing?")
  // (2) "sub-push": an Always-yours question ("Push the branch to origin main now?")
  const now = F.nowLabel();
  const parentCode = F.parseLine(service.readDoc(project, session.line)).front.id;
  service.writeDoc(project, "sub-restore", F.setAbove([
    "---",
    "id: PE-1826",
    "status: waiting",
    'who: "@fake"',
    `orchestrated by: ${parentCode}`,
    `orchestrated by slug: ${session.line}`,
    `created: ${now}`,
    "why: Restore the 499 deleted test files before implementing?",
    "---",
    "",
    "# Architecture Discussion",
    "",
    `## Ask · ${now}`,
    "",
    "Discuss local matching architecture",
    "",
    "## [x] Work 1 · @fake · 2 min",
    "",
    "Decision ready, one question.",
    "",
  ].join("\n"), F.QUESTIONS, F.renderQuestions([{
    text:"Restore the 499 deleted test files before implementing?",
    options:["Yes, restore them first", "No, they were removed on purpose"],
    from:"fake",
  }])));
  service.writeDoc(project, "sub-push", F.setAbove([
    "---",
    "id: PE-1827",
    "status: waiting",
    'who: "@fake"',
    `orchestrated by: ${parentCode}`,
    `orchestrated by slug: ${session.line}`,
    `created: ${now}`,
    "why: Push the branch to origin main now?",
    "---",
    "",
    "# Release Sub-Line",
    "",
    `## Ask · ${now}`,
    "",
    "Prepare release",
    "",
    "## [x] Work 1 · @fake · 2 min",
    "",
    "Ready to push.",
    "",
  ].join("\n"), F.QUESTIONS, F.renderQuestions([{
    text:"Push the branch to origin main now?",
    options:["Yes, push now", "No, wait"],
    from:"fake",
  }])));

  const state = service.stateOf(project);
  const sub = state.lines.find(l => l.id === "sub-restore");
  const subPush = state.lines.find(l => l.id === "sub-push");
  assert.ok(sub && subPush);
  for (const s of [sub, subPush]) {
    assert.equal(s.orchOwned, true);
    assert.equal(s.asksYou, undefined, "sub-Line never sets asksYou");
    assert.equal(LINE_STATUS.lineNeedsYou(s), false);
    assert.equal(LINE_STATUS.orchAnswers(s), true);
  }

  // summaryFrom propagates orchOwned so background project sidebars never flag sub-Line as needing user.
  const summary = service.summaryFrom(project, state);
  assert.equal(summary.lines.find(l => l.id === "sub-restore")?.orchOwned, true);
  assert.equal(summary.lines.find(l => l.id === "sub-push")?.orchOwned, true);

  // Direct user answer, steer, and dismiss-questions on either sub-Line are rejected.
  await assert.rejects(
    service.answer(project, "sub-restore", sub.questions[0].id, "Yes, restore them first"),
    { code:"PARENT_HANDLES_QUESTIONS", status:409 }
  );
  await assert.rejects(
    service.answer(project, "sub-push", subPush.questions[0].id, "Yes, push now"),
    { code:"PARENT_HANDLES_QUESTIONS", status:409 }
  );
  await assert.rejects(
    service.steerAction(project, "sub-restore", { text:"Yes, restore them first" }),
    { code:"PARENT_HANDLES_QUESTIONS", status:409 }
  );
  await assert.rejects(
    service.act(project, "sub-push", "dismiss-questions", {}),
    { code:"PARENT_HANDLES_QUESTIONS", status:409 }
  );

  // Even when Personal agent is on, personalEnd must skip Personal agent on an orchOwned sub-Line and wake the parent instead (including for Always-yours questions!).
  let personalCalled = false;
  // With the Personal agent paused (legacy-flags.js personalAgent:false) there is none to switch on: service.personal is null and the
  // sub-Line goes to its parent all the same. Forcing personalOn then would make the Work's prompt ask a Personal agent that is not there.
  if (service.personal) service.personalOn = () => true;
  service.personalDecide = async () => { personalCalled = true; return { auto:true, items:[{ answer:"Yes, restore them first" }] }; };
  service.personalEnd(project, "sub-push");

  const woken = () => F.parseLine(service.readDoc(project, session.line)).steps.filter(s => s.kind === "ask" && s.via === "Orchestrator");
  await until(() => woken().length === 1, "idle parent woken for sub-Line questions");
  assert.equal(personalCalled, false, "Personal agent must not answer sub-Lines directly");
  assert.match(woken()[0].text, /PE-1826 \((?:task|line) "sub-restore"\) asks:/);
  assert.match(woken()[0].text, /PE-1827 \((?:task|line) "sub-push"\) asks: \[[^\]]+\] \(ask the person on your own (?:Task|Line) first\) Push the branch to origin main now\?/);
  assert.match(woken()[0].text, /never tell them to open the (?:Subtask|subtask|sub-Line)/);
  await until(() => F.parseLine(service.readDoc(project, session.line)).status === "done" && !service.runs.size, "woken parent settled");

  // Parent can answer routine question directly; Always-yours question requires the user to speak on the parent Line first, then personSaid:true succeeds.
  const restoreQId = (await orchestrator.call(project, { do:"line", line:"sub-restore" })).questions[0].id;
  const restoreRes = await orchestrator.call(project, { do:"answer", line:"sub-restore", answers:{ [restoreQId]:"No, they were removed on purpose" } }, { session:session.line });
  assert.equal(restoreRes.ok, true);

  const pushQId = (await orchestrator.call(project, { do:"line", line:"sub-push" })).questions[0].id;
  await assert.rejects(
    orchestrator.call(project, { do:"answer", line:"sub-push", answers:{ [pushQId]:"No, wait" } }, { session:session.line }),
    { code:"PERSONS_QUESTION" }
  );
  service.writeDoc(project, session.line, F.updateSteps(service.readDoc(project, session.line), steps => {
    steps.push(F.askStep({ words:"No, wait for now" }));
  }));
  const pushRes = await orchestrator.call(project, { do:"answer", line:"sub-push", answers:{ [pushQId]:"No, wait" }, personSaid:true }, { session:session.line });
  assert.equal(pushRes.ok, true);
  assert.match(F.sectionText(service.readDoc(project, "sub-push"), F.DECIDED) || "", /No, wait/);
  await until(() => !service.runs.size && !service.lanes.size, "relayed answers settled");
});

test("UI renders sub-Line questions strictly read-only (Open parent, no answer controls) while keeping regular Lines interactive", () => {
  const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
  const ctx = vm.createContext({
    window,
    document,
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    Map,
    Set,
    WeakMap,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    navigator:{ platform:"MacIntel", userAgent:"" },
    addEventListener:() => {},
    removeEventListener:() => {},
    location:{ href:"http://127.0.0.1:3889/", origin:"http://127.0.0.1:3889", hash:"" },
    localStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    S:{ cur:"p1", projects:[], data:{}, route:{ view:"line", line:"sub-1" }, qDrafts:{}, lineReads:{} },
    HOSTED:null,
    ACT:{},
    SEND:{},
    AGENTS:{ claude:{ id:"claude", name:"Claude Code", color:"#d97706" }, you:{ id:"you", name:"You" } },
    agentInfo:id => ({ id:id || "claude", name:id === "claude" ? "Claude Code" : "Agent" }),
    av:who => `<span class="av">${who}</span>`,
    ic:name => `<i class="ic-${name}"></i>`,
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    inlineSay:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    stepLabel:s => String(s?.label || "Work 1").replace(/^Work(?=$|\s+\d+$)/, "Run"),
    stateChip:() => "",
    $:sel => document.querySelector(sel),
    $$:sel => [...document.querySelectorAll(sel)],
    project:() => p,
    parentLinesOf:(proj, line) => (line.orchestratedBySlug ? proj.lines.filter(x => x.id === line.orchestratedBySlug) : []),
    subLinesOf:() => [],
    lineById:(proj, id) => proj?.lines?.find(x => x.id === id) || null,
    allLines:proj => proj?.lines || [],
    isPinned:() => false,
    lineUnread:() => false,
    lineReads:{},
    railLineKey:(pid, id) => `${pid}:${id}`,
    railLinePositions:{},
    readCounts:() => true,
    LINE_UNREAD_MARK:"__unread__",
  });

  for (const file of ["packages/shared/line-status.js", "apps/web/lines/state.js", "apps/web/lines/pages.js", "apps/web/lines/line.js"]) {
    vm.runInContext(require("../helpers/source.js").source(file), ctx, { filename:file });
  }

  const parentLine = {
    id:"parent-1",
    slug:"parent-1",
    code:"PE-1792",
    title:"Local 100-200MB Jev-Style Model Feasibility",
    orchestratorRef:"PE-1792",
    status:"working",
    running:true,
    stations:[{ id:"ask-1", kind:"ask", text:"Discuss local matching" }, { id:"work-1", kind:"work", state:"active", agent:"antigravity" }],
    questions:[],
  };
  const subQuestion = {
    id:"q-restore",
    workId:"work-1",
    from:"claude",
    text:"Restore the 499 deleted test files before implementing?",
    options:["Yes, restore them first", "No, they were removed on purpose"],
  };
  const subLine = {
    id:"sub-1",
    slug:"sub-1",
    code:"PE-1826",
    title:"Architecture Discussion",
    orchestratedBy:"PE-1792",
    orchestratedBySlug:"parent-1",
    orchOwned:true,
    status:"waiting",
    why:subQuestion.text,
    questionRev:"rev-1",
    questions:[subQuestion],
    asking:{ kind:"topic", agent:"claude", step:"work-1", answerable:true, questions:[subQuestion] },
    stations:[
      { id:"ask-1", kind:"ask", byOrch:true, text:"Discuss architecture" },
      { id:"work-1", kind:"work", label:"Work 1", state:"wait", agent:"claude", questions:[subQuestion], questionRev:"rev-1", out:"Decision ready" },
    ],
  };
  const regularLine = {
    ...subLine,
    id:"reg-1",
    slug:"reg-1",
    code:"PE-1830",
    orchestratedBy:"",
    orchestratedBySlug:"",
    orchOwned:false,
    stations:[
      { id:"ask-1", kind:"ask", text:"Discuss architecture" },
      { id:"work-1", kind:"work", label:"Work 1", state:"wait", agent:"claude", questions:[subQuestion], questionRev:"rev-1", out:"Decision ready" },
    ],
  };
  const p = { id:"p1", lines:[parentLine, subLine, regularLine], landed:[], backlog:[], files:[], pictures:[] };
  ctx.__testProject = p;
  vm.runInContext("S.cur = 'p1'; S.projects = [__testProject]; S.data = { p1: __testProject };", ctx);

  // 1. Sub-line topic chooser card is strictly read-only with Open parent link and zero inputs/choices/send buttons.
  const subCardHtml = ctx.topicChooserHTML(p, subLine, subLine.stations[1]);
  const { document: subDoc } = parseHTML(`<div>${subCardHtml}</div>`);
  assert.ok(subDoc.querySelector(".q-card.is-parent-handled"), "renders calm read-only parent-handled card");
  assert.equal(subDoc.querySelectorAll("input, textarea").length, 0, "no reply input on sub-Line");
  assert.equal(subDoc.querySelectorAll('[data-act="pick-q-opt"], [data-act="submit-q-topic"], [data-act="dismiss-q"]').length, 0, "no answer/choice/dismiss controls on sub-Line");
  assert.equal(subDoc.querySelectorAll("ul.q-choices.is-readonly li").length, 2, "shows options read-only for process visibility");
  const openParent = subDoc.querySelector('button[data-act="open-line"][data-line="parent-1"]');
  assert.ok(openParent, "offers Open parent button");
  assert.doesNotMatch(subCardHtml, /is asking you|is waiting for you|Send reply|Send choices/i);
  assert.match(subCardHtml, /Claude Code asked parent/);
  assert.match(subCardHtml, /Handled by parent — Subtask questions are answered or asked on the parent Task\./);
  assert.match(subCardHtml, /Restore the 499 deleted test files before implementing\?/);

  // 2. Sub-line live tool prompt (including approval) is ALSO read-only.
  const toolSubLine = {
    ...subLine,
    asking:{ kind:"tool", id:"req-1", step:"work-1", agent:"claude", answerable:true, approval:true, toolName:"Bash", toolInput:"git checkout -- test/", questions:[{ id:"approve", text:"Allow Bash?", options:["Allow", "Deny"] }] },
  };
  const toolHtml = ctx.askedHTML(toolSubLine, { ...subLine.stations[1], asking:toolSubLine.asking });
  const { document: toolDoc } = parseHTML(`<div>${toolHtml}</div>`);
  assert.ok(toolDoc.querySelector(".q-card.is-parent-handled"));
  assert.equal(toolDoc.querySelectorAll("input, [data-act^='answer-tool']").length, 0, "no Allow/Deny/Steer inputs on sub-Line tool prompt");
  assert.match(toolHtml, /asked parent to use Bash/);
  assert.match(toolHtml, /Open parent/);

  // 3. Sub-line header, work badge, task card, composer placeholder, sidebar rail, lineHint, needsLook never say Needs you / Answer.
  assert.match(ctx.lineHeadStatusHTML(subLine, "wait"), /Waiting on parent/);
  assert.doesNotMatch(ctx.lineHeadStatusHTML(subLine, "wait"), /Waiting for your answer/);
  assert.match(ctx.workStopBadge(subLine.stations[1], subLine), /Waiting on parent/);
  assert.equal(ctx.boxWords(subLine), "Subtask questions are handled by the parent Task.");
  const { needsLook, lineHint } = vm.runInContext("({ needsLook, lineHint })", ctx);
  assert.equal(needsLook(p, subLine), false);
  assert.equal(lineHint(p, subLine), "");

  const grouped = ctx.groupLineTasks(p, subLine);
  assert.equal(grouped.tasks.length, 1);
  assert.equal(grouped.tasks[0].waiting, false);
  assert.equal(grouped.tasks[0].parentWaiting, true);
  assert.equal(grouped.tasks[0].stateKey, "parent");
  assert.equal(grouped.tasks[0].need, false);
  assert.equal(ctx.isTaskOpen(subLine, grouped.tasks[0], ""), true, "keeps waiting-on-parent task open so user inspecting process sees it");
  const taskHtml = ctx.lineTaskCardHTML(p, subLine, grouped.tasks[0], true);
  assert.match(taskHtml, /asked parent/);
  assert.doesNotMatch(taskHtml, /ln-gl is-ask/, "its mark does not ask the person");
  assert.match(taskHtml, /is-parent-handled/);
  assert.doesNotMatch(taskHtml, /is asking you|Send reply|lt-pill wait is-dot">Answer/);

  const railSub = ctx.railFacts(p, p, subLine, new Set(), false, new Set());
  assert.ok(railSub);
  assert.equal(railSub.need, false);
  assert.equal(railSub.needsReply, false);
  assert.equal(railSub.state, "working");

  // 4. Regular Line still renders the interactive question card as before!
  const regCardHtml = ctx.topicChooserHTML(p, regularLine, regularLine.stations[1]);
  const { document: regDoc } = parseHTML(`<div>${regCardHtml}</div>`);
  assert.ok(regDoc.querySelector(".q-card.is-topic-q"), "regular Line keeps interactive chooser");
  assert.equal(regDoc.querySelectorAll('[data-act="pick-q-opt"]').length, 2);
  assert.ok(regDoc.querySelector('input.q-input[data-q-kind="topic"]'));
  assert.match(regCardHtml, /Claude Code is asking you/);
});
