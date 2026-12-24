"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const F = require("../../modules/projects/format.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");
const Workflows = require("../../modules/workflows/workflows.js");

function makeFakeProject(wfMd) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-chk-rounds-"));
  const files = new Map();
  const project = { id:"p1", name:"PenEcho", docs:dir, code:dir };
  const store = {
    exists:(_p, rel) => files.has(rel),
    readText:(_p, rel) => ({ text:files.get(rel) || "" }),
    writeText:(_p, rel, text) => { files.set(rel, text); },
  };
  files.set("works/demo/wf-run-1.md", wfMd);
  const service = {
    store,
    workflows:Workflows.createWorkflows(store),
    presets:{ list:() => ({ presets:[] }) },
    key:(p, slug) => `${p.id}:${slug}`,
    heldWorks:() => [],
    readDoc:(_p, slug) => files.get(`lines/${slug}.md`) || "",
    stepDetail:(_p, slug, work) => `works/${slug}/${work.id}.md`,
    detailOf:(_p, rel) => {
      const raw = files.get(rel) || "";
      const fm = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
      const front = {};
      if (fm) {
        for (const line of fm[1].split("\n")) {
          const i = line.indexOf(":");
          if (i > 0) front[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
        }
      }
      const resM = /<!-- result:[^\n]*-->\n([\s\S]*?)\n<!-- \/result -->/.exec(raw);
      return { front, result:{ text:resM ? resM[1] : "" } };
    },
  };
  return { dir, files, project, service, cleanup:() => fs.rmSync(dir, { recursive:true, force:true }) };
}

function loadLineUi({ line, wfRules = {} } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files:[], pictures:[] };
  const S = { cur:"p1", route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const WF = {
    loaded:true,
    canRun:true,
    rules:{ enabled:true, showSteps:true, showTrail:true, allowChange:true, ...wfRules },
    list:[{ id:"feature-dev", name:"Feature development", description:"Build and verify.", enabled:true, valid:true }],
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S, ACT, WF, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Work", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    replaceMarkdownLinks:s => String(s ?? ""),
    holdMath:s => String(s ?? ""),
    nodeTools:() => "", deleteTool:() => "", stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code", codex:"Codex" }[id] || id || "Agent", mono:String(id || "Ag").slice(0, 2), color:"#2563eb" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:() => null,
    fileUrl:(_p, rel) => `/api/lines/p1/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(_p, rel) => `/api/lines/p1/file?path=${encodeURIComponent(rel)}`,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    copyText:() => {},
    api:async () => ({ ok:true, rows:[], files:[] }),
    act:async () => ({ ok:true }),
    toast:() => {},
    renderRail:() => {}, loadState:async () => {}, loadDoc:async () => ({ md:"" }),
    openQuestions:() => [], isPinned:() => false, isTodo:() => false, toReview:() => false, lineReviewed:() => false,
    STATE_TEXT:{ ready:"Ready", reviewed:"Reviewed", notes:"Notes" },
    lineState:l => l?.status || line.status || "done",
    latestWork:l => [...(l?.stations || [])].reverse().find(s => s.kind === "work") || null,
    currentStation:l => l.stations[l.stations.length - 1] || null,
    stateChip:() => "", projectsToggleHTML:() => "", chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }, { id:"codex" }],
    composerHTML:() => '<div class="composer"></div>',
    syncComposer:() => {}, focusComposer:() => {}, syncHash:() => {},
    reducedMotion:() => true, workPanelDocked:() => true,
    can:() => true, canMerge:() => false, canRate:() => false,
    reviewMark:() => "", ratingBadge:() => "", orchRatingBadge:() => "",
    nodeIcon:() => "", stepLabel:s => s?.label || "Work",
    lineWorking:l => Boolean(l?.running),
    workRunning:LINE_STATUS.workRunning,
    lineNeedsYou:LINE_STATUS.lineNeedsYou, orchAnswers:LINE_STATUS.orchAnswers, orchOwned:LINE_STATUS.orchOwned,
    branchChip:() => "", parentBarHTML:() => "", walkHTML:() => "",
    renderLineHeader:() => {}, subLinesOf:() => [],
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(require("../helpers/source.js").source("packages/shared/work-pricing.js"), ctx, { filename:"work-pricing.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), ctx, { filename:"line.js" });
  document.querySelector("#view").innerHTML = `
    <section class="lp is-tasks-view" id="linePage">
      <div id="lpHead"></div>
      <div id="lpScroll"><div id="lpTasks"></div><div id="lpThread" hidden></div><div id="lpLifecycle"></div></div>
      <aside id="lpPanel" hidden></aside>
    </section>`;
  ctx.paintLineLifecycle(proj, line);
  return { ctx, document, proj, line };
}

const words = el => String(el?.textContent || "").replace(/\s+/g, " ").trim();

test("workflow-run extracts checklist findings and per-round progress across 3 loop rounds", () => {
  const wfMd = require("../helpers/source.js").source("modules/workflows/library/feature-dev/workflow.md");
  const { files, project, service, cleanup } = makeFakeProject(wfMd);
  try {
    const lineMd = [
      "---",
      "title: Diagram editor fixes",
      "status: waiting",
      "workflow: feature-dev",
      "workflow run: 1",
      "workflow state: paused",
      "workflow loop: build-loop",
      "workflow round: 3",
      "workflow note: Paused after 3 rounds: verify checks did not pass.",
      "---",
      "",
      "## Ask 1",
      "Add diagram rename and hand-mode editing.",
      "",
      "## [x] Work 1 · @claude",
      "Implemented diagram editor.",
      "",
      "## [x] Work 2 · @codex",
      "Checks: pass=7 fail=1 unverified=0 blocked=0",
      "",
      "## [x] Work 3 · @claude",
      "Fixed hand-mode persistence.",
      "",
      "## [x] Work 4 · @codex",
      "Checks: pass=7 fail=1 unverified=0 blocked=0",
      "",
      "## [x] Work 5 · @claude",
      "Flushed pending input before Add.",
      "",
      "## [x] Work 6 · @codex",
      "Checks: pass=7 fail=1 unverified=0 blocked=0",
      "",
    ].join("\n");

    const mkWork = (step, round, extraFront, body) => [
      "---",
      "workflow id: feature-dev",
      "workflow run: 1",
      `workflow step: ${step}`,
      `workflow round: ${round}`,
      ...extraFront,
      "---",
      "<!-- result: the agent's last message -->",
      body,
      "<!-- /result -->",
    ].join("\n");

    files.set("lines/demo.md", lineMd);
    files.set("works/demo/work-1.md", mkWork("build", 1, [], "Implemented diagram editor and hand-mode toolbar."));
    files.set("works/demo/work-2.md", mkWork("verify", 1, [
      "workflow step checking: yes",
      "workflow checks: pass=7 fail=1 unverified=0 blocked=0",
    ], [
      "- [PASS] C1: Diagram renders.",
      "- [FAIL] C4: Hand-mode edits are lost after page refresh.",
      "Checks: pass=7 fail=1 unverified=0 blocked=0",
    ].join("\n")));
    files.set("works/demo/work-3.md", mkWork("build", 2, [], "Fixed hand-mode persistence on refresh and added unit tests."));
    files.set("works/demo/work-4.md", mkWork("verify", 2, [
      "workflow step checking: yes",
      "workflow checks: pass=7 fail=1 unverified=0 blocked=0",
    ], [
      "- [PASS] C4: Hand-mode edits persist after refresh.",
      "- [FAIL] C6: Clicking Add without pressing Enter loses the typed name.",
      "Checks: pass=7 fail=1 unverified=0 blocked=0",
    ].join("\n")));
    files.set("works/demo/work-5.md", mkWork("build", 3, [], "Flushed pending input before Add; all eight acceptance checks now pass."));
    files.set("works/demo/work-6.md", mkWork("verify", 3, [
      "workflow step checking: yes",
      "workflow checks: pass=7 fail=1 unverified=0 blocked=0",
    ], [
      "- [PASS] C6: Clicking Add preserves the typed name.",
      "- [FAIL] C7: Clicking Rename without pressing Enter loses the typed name.",
      "Checks: pass=7 fail=1 unverified=0 blocked=0",
    ].join("\n")));

    const doc = F.parseLine(lineMd);
    const runState = WorkflowRun.stateOf(doc, { service, project, slug:"demo" });
    const payload = WorkflowRun.linePayload(runState);

    const verifyStep = payload.steps.find(s => s.id === "verify");
    assert.ok(verifyStep, "verify step exists");
    assert.equal(verifyStep.round, 3);
    assert.equal(verifyStep.maxRounds, 3);
    assert.equal(verifyStep.review?.verdict?.kind, "checklist");
    assert.equal(verifyStep.review?.verdict?.pass, 7);
    assert.equal(verifyStep.review?.verdict?.fail, 1);
    assert.equal(verifyStep.review?.findings?.length, 1);
    assert.equal(verifyStep.review.findings[0].sev, "FAIL");
    assert.match(verifyStep.review.findings[0].text, /Rename without pressing Enter/i);

    assert.ok(Array.isArray(payload.loopState?.rounds), "loopState.rounds exposed");
    assert.equal(payload.loopState.rounds.length, 3);
    assert.equal(payload.loopState.rounds[0].round, 1);
    assert.match(payload.loopState.rounds[0].steps.find(s => s.id === "verify")?.findings?.[0]?.text || "", /Hand-mode edits/i);
    assert.match(payload.loopState.rounds[1].steps.find(s => s.id === "build")?.summary || "", /Fixed hand-mode persistence/i);
    assert.match(payload.loopState.rounds[1].steps.find(s => s.id === "verify")?.findings?.[0]?.text || "", /Clicking Add/i);
    assert.match(payload.loopState.rounds[2].steps.find(s => s.id === "verify")?.findings?.[0]?.text || "", /Clicking Rename/i);
  } finally {
    cleanup();
  }
});

test("Line UI never shows Nothing to fix for failed checklist verdict and displays failure reasons and round progress", () => {
  const workflow = {
    id:"feature-dev",
    name:"Feature development",
    run:1,
    state:"paused",
    note:"Paused after 3 rounds: verify checks did not pass.",
    loopState:{
      id:"build-loop",
      name:"Build and verify",
      round:3,
      maxRounds:3,
      until:"verify checks pass",
      onLimit:"pause",
      paused:true,
      pauseReason:"Paused after 3 rounds: verify checks did not pass.",
      rounds:[
        {
          round:1,
          steps:[
            { id:"build", name:"Implement and test", workId:"w1", state:"done", isChecking:false, summary:"Implemented diagram editor and hand-mode toolbar." },
            {
              id:"verify", name:"Independent verification", workId:"w2", state:"done", isChecking:true,
              verdict:{ kind:"checklist", pass:7, fail:1, unverified:0, blocked:0 },
              findings:[{ sev:"FAIL", text:"C4: Hand-mode edits are lost after page refresh." }],
            },
          ],
        },
        {
          round:2,
          steps:[
            { id:"build", name:"Implement and test", workId:"w3", state:"done", isChecking:false, summary:"Fixed hand-mode persistence on refresh." },
            {
              id:"verify", name:"Independent verification", workId:"w4", state:"done", isChecking:true,
              verdict:{ kind:"checklist", pass:7, fail:1, unverified:0, blocked:0 },
              findings:[{ sev:"FAIL", text:"C6: Clicking Add without pressing Enter loses the typed name." }],
            },
          ],
        },
        {
          round:3,
          steps:[
            { id:"build", name:"Implement and test", workId:"w5", state:"done", isChecking:false, summary:"Flushed pending input before Add." },
            {
              id:"verify", name:"Independent verification", workId:"w6", state:"done", isChecking:true,
              verdict:{ kind:"checklist", pass:7, fail:1, unverified:0, blocked:0 },
              findings:[{ sev:"FAIL", text:"C7: Clicking Rename without pressing Enter loses the typed name." }],
            },
          ],
        },
      ],
    },
    steps:[
      {
        id:"build", name:"Implement and test", type:"normal", isChecking:false, state:"done", workId:"w5",
        agent:"Claude Code", agentId:"claude", loopId:"build-loop", loopRound:3, loopMaxRounds:3, round:3, maxRounds:3,
      },
      {
        id:"verify", name:"Independent verification", type:"review", isChecking:true, state:"done", workId:"w6",
        agent:"Codex", agentId:"codex", loopId:"build-loop", loopRound:3, loopMaxRounds:3, round:3, maxRounds:3,
        review:{
          verdict:{ kind:"checklist", pass:7, fail:1, unverified:0, blocked:0 },
          findings:[{ sev:"FAIL", text:"C7: Clicking Rename without pressing Enter loses the typed name." }],
        },
        helpers:{
          skills:[],
          opinions:[{ id:"acceptance-review", name:"Acceptance review" }],
          verdict:{ kind:"checklist", pass:7, fail:1, unverified:0, blocked:0 },
          findings:[{ sev:"FAIL", text:"C7: Clicking Rename without pressing Enter loses the typed name." }],
        },
      },
    ],
  };

  const line = {
    id:"l1", slug:"demo", title:"Diagram editor fixes", status:"waiting", running:false, workflow,
    stations:[
      { id:"a1", kind:"ask", label:"Ask 1", out:"Add diagram rename and hand-mode editing." },
      { id:"w1", kind:"work", label:"Work 1", agent:"claude", state:"done", out:"Implemented diagram editor." },
      { id:"w2", kind:"work", label:"Work 2", agent:"codex", state:"done", out:"Checks: pass=7 fail=1 unverified=0 blocked=0" },
      { id:"w3", kind:"work", label:"Work 3", agent:"claude", state:"done", out:"Fixed hand-mode persistence." },
      { id:"w4", kind:"work", label:"Work 4", agent:"codex", state:"done", out:"Checks: pass=7 fail=1 unverified=0 blocked=0" },
      { id:"w5", kind:"work", label:"Work 5", agent:"claude", state:"done", out:"Flushed pending input before Add; all eight acceptance checks now pass." },
      { id:"w6", kind:"work", label:"Work 6", agent:"codex", state:"done", out:"- [FAIL] C7: Clicking Rename without pressing Enter loses the typed name.\nChecks: pass=7 fail=1 unverified=0 blocked=0" },
    ],
  };

  const { ctx, document } = loadLineUi({ line });
  const tasksEl = document.querySelector("#lpTasks");
  const allText = words(tasksEl);

  assert.doesNotMatch(allText, /Nothing to fix/i, "Expanded ledger must never show Nothing to fix when checks failed");
  assert.match(allText, /7\/8 passed/, "Shows passed count out of total");
  assert.match(allText, /1 failed/, "Shows failed count");
  assert.match(allText, /Clicking Rename without pressing Enter/, "Directly displays the failure reason");
  assert.match(allText, /Round 3\/3/, "Shows loop round pill on step");

  const roundsEl = tasksEl.querySelector(".lt-wf-rounds");
  assert.ok(roundsEl, "Renders per-round progress section");
  const roundsText = words(roundsEl);
  assert.match(roundsText, /Round 1|R1/, "Shows Round 1");
  assert.match(roundsText, /Hand-mode edits/, "Shows Round 1 failure");
  assert.match(roundsText, /Fixed hand-mode persistence/, "Shows Round 2 fix progress");
  assert.match(roundsText, /Clicking Add/, "Shows Round 2 failure");
  assert.match(roundsText, /Clicking Rename/, "Shows Round 3 failure");

  // Challenger count badge should show (1), not (0) with is-clean.
  const chlCnt = tasksEl.querySelector(".wf-h-cnt");
  assert.ok(chlCnt, "Challenger count badge rendered");
  assert.equal(words(chlCnt), "(1)");
  assert.equal(chlCnt.classList.contains("is-clean"), false);

  // Folded summary must also never show Nothing to fix, and must show failure reason + rounds.
  const foldedHtml = vm.runInContext("wfFoldedSummaryHTML", ctx)(line, { id:"t1", workflow, running:false }, { canEdit:true, running:false });
  assert.doesNotMatch(foldedHtml, /Nothing to fix/i, "Folded summary must not show Nothing to fix");
  assert.match(foldedHtml, /7\/8 passed/);
  assert.match(foldedHtml, /1 failed/);
  assert.match(foldedHtml, /Clicking Rename without pressing Enter/);

  // Challenger panel must also not show Nothing to fix.
  const opinionHtml = vm.runInContext("wfOpinionBodyHTML", ctx)({
    k:"done",
    verdict:{ kind:"checklist", pass:7, fail:1, unverified:0, blocked:0 },
    findings:[],
    steps:workflow.steps,
    st:workflow.steps[1],
  }, line, "so:acceptance-review");
  assert.doesNotMatch(opinionHtml, /Nothing to fix/i, "Challenger panel must not show Nothing to fix even without parsed findings");
  assert.match(opinionHtml, /7\/8/);
});

test("Line UI shows green checks passed when all checklist checks pass", () => {
  const workflow = {
    id:"feature-dev",
    name:"Feature development",
    run:1,
    state:"done",
    steps:[
      {
        id:"verify", name:"Independent verification", type:"review", isChecking:true, state:"done", workId:"w2",
        agent:"Codex", agentId:"codex",
        review:{ verdict:{ kind:"checklist", pass:8, fail:0, unverified:0, blocked:0 }, findings:[] },
      },
    ],
  };
  const line = {
    id:"l2", slug:"demo-pass", title:"All pass", status:"done", running:false, workflow,
    stations:[
      { id:"a1", kind:"ask", label:"Ask 1", out:"Build it." },
      { id:"w2", kind:"work", label:"Work 2", agent:"codex", state:"done", out:"Checks: pass=8 fail=0 unverified=0 blocked=0" },
    ],
  };
  const { document } = loadLineUi({ line });
  const text = words(document.querySelector("#lpTasks"));
  assert.match(text, /8\/8 checks passed/i);
  assert.doesNotMatch(text, /failed/i);
});

test("checklist findings extract UNVERIFIED and BLOCKED (with blockedReason fallback) and UI renders them without Nothing to fix", () => {
  const parsed = WorkflowRun.checklistFindingsOf([
    "- [PASS] C1: Works.",
    "- [UNVERIFIED] C2: Could not verify mobile viewport.",
    "Checks: pass=1 fail=0 unverified=1 blocked=1",
    "Blocked: Missing staging credentials",
  ].join("\n"), [], { kind:"checklist", pass:1, fail:0, unverified:1, blocked:1, blockedReason:"Missing staging credentials" });

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].sev, "UNVERIFIED");
  assert.match(parsed[0].text, /mobile viewport/i);
  assert.equal(parsed[1].sev, "BLOCKED");
  assert.match(parsed[1].text, /Missing staging credentials/i);

  const workflow = {
    id:"feature-dev",
    name:"Feature development",
    run:1,
    state:"paused",
    steps:[
      {
        id:"verify", name:"Independent verification", type:"review", isChecking:true, state:"done", workId:"w2",
        agent:"Codex", agentId:"codex",
        review:{
          verdict:{ kind:"checklist", pass:1, fail:0, unverified:1, blocked:1, blockedReason:"Missing staging credentials" },
          findings:parsed,
        },
      },
    ],
  };
  const line = {
    id:"l3", slug:"demo-blocked", title:"Blocked check", status:"waiting", running:false, workflow,
    stations:[
      { id:"a1", kind:"ask", label:"Ask 1", out:"Verify staging." },
      { id:"w2", kind:"work", label:"Work 2", agent:"codex", state:"done", out:"Checks: pass=1 fail=0 unverified=1 blocked=1" },
    ],
  };
  const { document } = loadLineUi({ line });
  const text = words(document.querySelector("#lpTasks"));
  assert.doesNotMatch(text, /Nothing to fix/i);
  assert.match(text, /1\/3 passed/);
  assert.match(text, /1 unverified/);
  assert.match(text, /1 blocked/);
  assert.match(text, /Missing staging credentials/);
  assert.match(text, /mobile viewport/);
});

test("severity verdict with zero issues still shows Nothing to fix", () => {
  const workflow = {
    id:"coding",
    name:"Coding",
    run:1,
    state:"done",
    steps:[
      {
        id:"review", name:"Review", type:"review", isChecking:true, state:"done", workId:"w2",
        agent:"Codex", agentId:"codex",
        review:{ verdict:{ p0:0, p1:0, p2:0, p3:0 }, findings:[] },
      },
    ],
  };
  const line = {
    id:"l4", slug:"demo-sev", title:"Clean severity review", status:"done", running:false, workflow,
    stations:[
      { id:"a1", kind:"ask", label:"Ask 1", out:"Small change." },
      { id:"w2", kind:"work", label:"Work 2", agent:"codex", state:"done", out:"Review: P0=0 P1=0 P2=0 P3=0" },
    ],
  };
  const { document } = loadLineUi({ line });
  assert.match(words(document.querySelector("#lpTasks")), /Nothing to fix/);
});

test("checklistFindingsOf keeps short non-empty reasons and supports 13+ items with continuation details", () => {
  const shortOut = WorkflowRun.checklistFindingsOf(
    "- [FAIL] 超时\nChecks: pass=0 fail=1 unverified=0 blocked=0",
    [],
    { kind:"checklist", pass:0, fail:1, unverified:0, blocked:0 },
  );
  assert.equal(shortOut.length, 1);
  assert.equal(shortOut[0].sev, "FAIL");
  assert.equal(shortOut[0].text, "超时");

  const manyLines = [];
  for (let i = 1; i <= 13; i++) {
    manyLines.push(`- [FAIL] C${i}: 校验项 ${i} 失败`);
    if (i === 1) manyLines.push("  原因是验证码已过期");
  }
  manyLines.push("Checks: pass=0 fail=13 unverified=0 blocked=0");
  const manyOut = WorkflowRun.checklistFindingsOf(
    manyLines.join("\n"),
    [],
    { kind:"checklist", pass:0, fail:13, unverified:0, blocked:0 },
  );
  assert.equal(manyOut.length, 13);
  assert.equal(manyOut[0].detail, "原因是验证码已过期");
  assert.match(manyOut[12].text, /校验项 13 失败/);
});

test("workflow-run round summary preserves short Chinese text and skips markdown headings for body text", () => {
  const wfMd = require("../helpers/source.js").source("modules/workflows/library/feature-dev/workflow.md");
  const { files, project, service, cleanup } = makeFakeProject(wfMd);
  try {
    const lineMd = [
      "---",
      "title: Login fix",
      "status: waiting",
      "workflow: feature-dev",
      "workflow run: 1",
      "workflow state: paused",
      "workflow loop: build-loop",
      "workflow round: 2",
      "workflow note: Paused after 2 rounds.",
      "---",
      "",
      "## Ask 1",
      "Fix login.",
      "",
      "## [x] Work 1 · @claude",
      "已修复",
      "",
      "## [x] Work 2 · @codex",
      "Checks: pass=0 fail=1 unverified=0 blocked=0",
      "",
      "## [x] Work 3 · @claude",
      "## 本轮修复内容",
      "",
      "## [x] Work 4 · @codex",
      "Checks: pass=0 fail=1 unverified=0 blocked=0",
      "",
    ].join("\n");

    const mkWork = (step, round, extraFront, body) => [
      "---",
      "workflow id: feature-dev",
      "workflow run: 1",
      `workflow step: ${step}`,
      `workflow round: ${round}`,
      ...extraFront,
      "---",
      "<!-- result: the agent's last message -->",
      body,
      "<!-- /result -->",
    ].join("\n");

    files.set("lines/demo.md", lineMd);
    files.set("works/demo/work-1.md", mkWork("build", 1, [], "已修复"));
    files.set("works/demo/work-2.md", mkWork("verify", 1, [
      "workflow step checking: yes",
      "workflow checks: pass=0 fail=1 unverified=0 blocked=0",
    ], "- [FAIL] 超时\nChecks: pass=0 fail=1 unverified=0 blocked=0"));
    files.set("works/demo/work-3.md", mkWork("build", 2, [], "## 本轮修复内容\n- 修复了验证码过期后的重试逻辑"));
    files.set("works/demo/work-4.md", mkWork("verify", 2, [
      "workflow step checking: yes",
      "workflow checks: pass=0 fail=1 unverified=0 blocked=0",
    ], "- [FAIL] 登录校验失败\n  原因是验证码已过期\nChecks: pass=0 fail=1 unverified=0 blocked=0"));

    const doc = F.parseLine(lineMd);
    const payload = WorkflowRun.linePayload(WorkflowRun.stateOf(doc, { service, project, slug:"demo" }));
    const rounds = payload.loopState?.rounds || [];
    assert.equal(rounds.length, 2);
    assert.equal(rounds[0].steps.find(s => s.id === "build")?.summary, "已修复");
    assert.equal(rounds[0].steps.find(s => s.id === "verify")?.findings?.[0]?.text, "超时");
    assert.equal(rounds[1].steps.find(s => s.id === "build")?.summary, "修复了验证码过期后的重试逻辑");
    assert.equal(rounds[1].steps.find(s => s.id === "verify")?.findings?.[0]?.detail, "原因是验证码已过期");
  } finally {
    cleanup();
  }
});

test("Line UI shows finding detail, expands 13+ round failures on click, and lists all non-checking steps in order", () => {
  const manyFindings = Array.from({ length: 13 }, (_, idx) => ({
    sev: "FAIL",
    text: `C${idx + 1}: 校验项 ${idx + 1} 失败`,
    ...(idx === 0 ? { detail: "原因是验证码已过期" } : {}),
  }));

  const workflow = {
    id:"feature-dev",
    name:"Feature development",
    run:1,
    state:"paused",
    note:"Paused after 1 round.",
    loopState:{
      id:"build-loop",
      name:"Build and verify",
      round:1,
      maxRounds:3,
      until:"verify checks pass",
      onLimit:"pause",
      paused:true,
      pauseReason:"Paused after 1 round.",
      rounds:[
        {
          round:1,
          steps:[
            { id:"prep", name:"准备环境", workId:"w1", state:"done", isChecking:false, summary:"第一步准备环境" },
            { id:"build", name:"修复登录", workId:"w2", state:"done", isChecking:false, summary:"第二步修复登录" },
            {
              id:"verify", name:"Independent verification", workId:"w3", state:"done", isChecking:true,
              verdict:{ kind:"checklist", pass:0, fail:13, unverified:0, blocked:0 },
              findings:manyFindings,
            },
          ],
        },
      ],
    },
    steps:[
      { id:"prep", name:"准备环境", type:"normal", isChecking:false, state:"done", workId:"w1", agent:"Claude Code", agentId:"claude", round:1, maxRounds:3 },
      { id:"build", name:"修复登录", type:"normal", isChecking:false, state:"done", workId:"w2", agent:"Claude Code", agentId:"claude", round:1, maxRounds:3 },
      {
        id:"verify", name:"Independent verification", type:"review", isChecking:true, state:"done", workId:"w3",
        agent:"Codex", agentId:"codex", round:1, maxRounds:3,
        review:{ verdict:{ kind:"checklist", pass:0, fail:13, unverified:0, blocked:0 }, findings:manyFindings },
      },
    ],
  };

  const line = {
    id:"l5", slug:"demo-multi", title:"Multi-step round", status:"waiting", running:false, workflow,
    stations:[
      { id:"a1", kind:"ask", label:"Ask 1", out:"Fix login." },
      { id:"w1", kind:"work", label:"Work 1", agent:"claude", state:"done", out:"第一步准备环境" },
      { id:"w2", kind:"work", label:"Work 2", agent:"claude", state:"done", out:"第二步修复登录" },
      { id:"w3", kind:"work", label:"Work 3", agent:"codex", state:"done", out:"Checks: pass=0 fail=13 unverified=0 blocked=0" },
    ],
  };

  const { ctx, document } = loadLineUi({ line });
  const roundsEl = document.querySelector("#lpTasks .lt-wf-rounds");
  assert.ok(roundsEl, "Renders rounds block");

  // Both non-checking steps appear in execution order.
  const progBtns = [...roundsEl.querySelectorAll(".lt-rnd-prog .lt-rnd-fix")];
  assert.equal(progBtns.length, 2);
  assert.match(words(progBtns[0]), /第一步准备环境/);
  assert.equal(progBtns[0].dataset.step, "w1");
  assert.match(words(progBtns[1]), /第二步修复登录/);
  assert.equal(progBtns[1].dataset.step, "w2");

  // Continuation detail is directly visible; initially 3 issues + "Show 10 more" toggle.
  assert.match(words(roundsEl), /原因是验证码已过期/);
  assert.equal(roundsEl.querySelectorAll(".lt-rnd-issue").length, 3);
  const moreBtn = roundsEl.querySelector('[data-act="lt-round-issues-toggle"]');
  assert.ok(moreBtn, "Renders expand toggle for remaining issues");
  assert.equal(words(moreBtn), "Show 10 more");
  assert.equal(moreBtn.getAttribute("aria-expanded"), "false");

  // Clicking expand reveals all 13 issues and flips button to "Show fewer".
  ctx.ACT["lt-round-issues-toggle"](moreBtn);
  const roundsAfter = document.querySelector("#lpTasks .lt-wf-rounds");
  assert.equal(roundsAfter.querySelectorAll(".lt-rnd-issue").length, 13);
  assert.match(words(roundsAfter), /校验项 13 失败/);
  const lessBtn = roundsAfter.querySelector('[data-act="lt-round-issues-toggle"]');
  assert.equal(words(lessBtn), "Show fewer");
  assert.equal(lessBtn.getAttribute("aria-expanded"), "true");

  // Clicking again collapses back to 3.
  ctx.ACT["lt-round-issues-toggle"](lessBtn);
  assert.equal(document.querySelector("#lpTasks .lt-wf-rounds").querySelectorAll(".lt-rnd-issue").length, 3);
});
