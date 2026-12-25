"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const { Service } = require("../../modules/lines/service.js");
const { PLAYBOOK_NEXT_STEPS, PLAYBOOK_DECISION_RULES, decisionRuleFor } = require("../../modules/skills/playbooks.js");
const { createLineGrouping } = require("../../modules/lines/line-grouping.js");

function makeTmpDir(prefix) {
  const base = path.join(__dirname, "../../.tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  return fs.mkdtempSync(path.join(base, prefix));
}

function makeTempProject() {
  const root = makeTmpDir("right-panel-decisions-");
  const stateDir = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  const agents = { available:() => [{ id:"antigravity", available:true }, { id:"claude", available:true }], get:id => ({ id, available:true }) };
  const service = new Service({ directory:stateDir, agents, autoWatch:false });
  const project = service.store.create({ name:"Demo", docsPath });
  return { root, store:service.store, project, service, cleanup:() => { try { service.close?.(); } catch {} fs.rmSync(root, { recursive:true, force:true }); } };
}

function loadLineUi({ line, files = [], pictures = [], lifecycle = null, subLines = [], storage = {} } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const lsData = { ...storage };
  const localStorage = {
    getItem:k => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
    setItem:(k, v) => { lsData[k] = String(v); },
    removeItem:k => { delete lsData[k]; },
  };
  const calls = [], toasts = [], feedbacks = [];
  const ACT = {};
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files, pictures };
  const S = { route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url.endsWith("/lifecycle")) return { lifecycle };
    return { ok:true };
  };
  const context = {
    window, document, localStorage, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S, ACT, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    STATE_TEXT:{ working:"Working", waiting:"Needs you", done:"Done", ready:"Done", error:"Stopped" },
    KIND:{ ask:"Ask", work:"Work", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    nodeTools:() => "",
    deleteTool:() => "",
    stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code", codex:"Codex" }[id] || id || "Agent" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:(p, rel) => (p?.files || []).find(f => f.path === rel) || null,
    fileUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    copyText:() => {},
    api,
    act:async (l, verb, body) => { calls.push({ url:`/topics/${l.slug}/${verb}`, method:"POST", body }); return { ok:true }; },
    toast:(m, opts) => toasts.push({ msg:m, opts }),
    renderRail:() => {},
    loadState:async () => {},
    loadDoc:async () => ({ md:"" }),
    openQuestions:() => [],
    isPinned:() => false,
    workRunning:() => false,
    lineWorking:() => false,
    isTodo:() => false,
    lineReviewed:() => false,
    lineNeedsYou:x => Boolean(x?.status === "waiting" && (!x.orchestratedBy || x.asksYou)),
    lineState:() => line.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || null,
    stateChip:() => "",
    projectsToggleHTML:() => "",
    chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }],
    can:() => true,
    canRate:s => Boolean(s && s.kind === "work" && s.state === "done"),
    branchChip:() => "",
    canvasByPath:(p, rel) => (p?.pictures || []).find(c => c.path === rel || c.source === rel) || null,
    pptDownloadButton:() => "",
    picturePreview:(p, rel, title) => `<img src="${rel}" alt="${title || ""}">`,
    FILE_ICON:() => "doc",
    nodeIcon:() => "",
    stepLabel:s => s.label || s.id,
    reducedMotion:() => true,
    flPreviewMount:() => {},
    paLineChipHTML:() => "",
    paLineHTML:() => "",
    subLinesOf:() => subLines,
    composerHTML:() => '<form class="composer"><textarea class="cmp-input"></textarea></form>',
    syncComposer:() => {},
    wireComposers:() => {},
    mountLineBrowser:() => {},
    unmountLineBrowser:() => {},
    attachPanelOutsideClose:() => {},
    detachPanelOutsideClose:() => {},
    pollActivity:() => {},
    syncHash:() => {},
    render:() => {},
    canMarkReviewed:() => false,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(require("../helpers/source.js").source("packages/shared/line-status.js"), context);
  vm.runInContext(`
    globalThis.LINE_STATUS = LINE_STATUS;
    var nextToReview = LINE_STATUS.nextToReview;
    var toReview = LINE_STATUS.toReview;
    var lineReviewed = LINE_STATUS.lineReviewed;
    var shownState = LINE_STATUS.shownState;
    var canMarkReviewed = LINE_STATUS.canMarkReviewed;
  `, context);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), context);
  vm.runInContext(`sendFeedback = async (l, payload) => { __feedbacks.push({ line:l.id, ...payload }); };`, Object.assign(context, { __feedbacks:feedbacks }));
  const mount = () => {
    document.getElementById("view").innerHTML = context.lineHTML(proj, S.route);
    if (lifecycle) {
      vm.runInContext(`LINE_LIFE.cache.set(lineLifecycleKey(project(), project().lines[0]), { data:${JSON.stringify(lifecycle)}, rev:"r1", at:Date.now(), pending:false });`, context);
    }
    context.paintLineLifecycle(proj, line);
  };
  return { document, S, ACT, calls, toasts, feedbacks, proj, context, lsData, mount };
}

// Outputs no longer carry their own Accept; earlier saved picks/declines still flow through the same handlers.
function outputButton(ui, attrs) {
  const el = ui.document.createElement("button");
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(`data-${k}`, v);
  return el;
}
function pickOutput(ui, { line, task, step, path, title = "" }) {
  return ui.ACT["lt-accept-output"](outputButton(ui, { line, task, step, steps:step, path, title }));
}

test("Step 1: Not-checked caveats never appear in LEFT/Needs you or top pill, and collapse into deduplicated quiet footnotes", () => {
  const grouping = createLineGrouping();
  const slug = "local-matcher";
  const line = {
    id:slug,
    slug,
    title:"Local 100-200MB Model Feasibility",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Implement local SQLite helper matching", when:"2026-12-08 09:00", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:true,
        when:"2026-12-08 09:20",
        out:"Implemented SQLite FTS5 matcher.\n\nNot checked: A full live 108 MB download from Hugging Face to slice and benchmark the real 27.1 MB production pack end-to-end; and unrelated test files outside the Lines/Skills/Helper matcher suites.",
        tasks:[{ state:"open", text:"Benchmark real pack latency on Windows" }],
        outputs:[{ kind:"file", path:"modules/skills/helper-db.js", title:"helper-db.js" }],
        files:[], pictures:[],
      },
      { id:"ask-2", index:2, kind:"ask", text:"Verify the matcher and summarize where keywords are used", when:"2026-12-09 06:25", files:[], pictures:[] },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", agent:"antigravity", state:"done", reviewed:false,
        when:"2026-12-09 06:30",
        out:"Summarized all call sites.\n\nNot checked: A full live 108 MB download from Hugging Face to slice the real 27.1 MB pack end-to-end (only the real 6 KB ONNX header and local/mocked pack servers were tested); live agent submission on a restarted PenEcho server on port 3889.",
        tasks:[{ state:"open", text:"Add multi-language synonyms" }],
        files:[], pictures:[],
      },
    ],
  };

  const life = grouping.projectLineLifecycle(line);
  assert.deepEqual(life.brief.left, [], "server brief.left contains zero not-checked caveats or open task rows");
  assert.deepEqual(life.brief.decisions, [], "server brief.decisions stays empty until user records an actual choice or decline");
  assert.ok(life.decisionRules && typeof life.decisionRules === "object", "lifecycle exposes server decisionRules");
  assert.equal(life.brief.footnotes.notChecked.length, 3, "near-duplicate Hugging Face caveats deduplicate cleanly into one entry");
  assert.ok(!life.brief.footnotes.notChecked.some(x => /^and\s+/i.test(x.text)), "split fragments strip leading 'and '");
  assert.equal(life.brief.footnotes.openTasks.length, 2, "open tasks stay in collapsed footnotes");

  const ui = loadLineUi({ line, lifecycle:life });
  ui.mount();
  const briefHtml = ui.context.lineBriefHTML(ui.proj, line, ui.context.lineStepsModel(ui.proj, line), life, { inDrawer:true });

  assert.doesNotMatch(briefHtml, /Check:\s*A full live 108 MB|Check:\s*and unrelated/, "no scraped Check: rows in right panel");
  assert.doesNotMatch(briefHtml, />Left</, "old noisy Left heading is gone");
  assert.doesNotMatch(briefHtml, />Decisions</, "Decisions section stays hidden when no real user decisions exist");
  assert.match(briefHtml, /3 things not checked/, "quiet collapsed not-checked footnote is shown");
  assert.match(briefHtml, /2 planned items not started/, "quiet collapsed planned-items footnote is shown");
  assert.doesNotMatch(briefHtml, /data-act="life-start-left"/, "footnotes have zero Start buttons");

  assert.doesNotMatch(briefHtml, />Needs you</, "the Brief omits the decision list when no decisions are pending");
});

test("Step 2: Decision-worthy deliverables gate right-panel Needs you, show every option, and keep quiet Accept on routine cards", () => {
  const slug = "landing-redesign";
  const pageOuts = [1, 2, 3, 4, 5].map(n => ({ kind:"page", path:`files/${slug}/opt-${n}.html`, title:`Direction ${n}` }));
  const line = {
    id:slug,
    slug,
    title:"Landing page redesign",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Quick question: what colors do we use today?", when:"2026-12-09 09:00", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:false,
        when:"2026-12-09 09:05", out:"Today the app uses slate ink and sky blue accents.",
        outputs:[{ kind:"file", path:"apps/web/lines/line.css", title:"line.css" }],
        files:[], pictures:[],
      },
      { id:"ask-2", index:2, kind:"ask", text:"Design 5 directions for the landing page", when:"2026-12-09 09:10", files:[], pictures:[] },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", agent:"antigravity", state:"done", reviewed:false,
        when:"2026-12-09 09:20", out:"Created 5 interactive directions.",
        outputs:[...pageOuts, { kind:"file", path:"src/app.js", title:"app.js" }],
        files:[], pictures:[],
      },
    ],
  };
  const files = pageOuts.map((o, i) => ({ path:o.path, title:o.title, kind:"page", mtime:100 + i }));
  const lifecycle = {
    playbook:{ id:"feature", name:"Feature", stages:[{ id:"idea", name:"Idea" }, { id:"design", name:"Design" }, { id:"build", name:"Build" }] },
    nextSteps:PLAYBOOK_NEXT_STEPS.feature,
    decisionRules:decisionRuleFor("feature"),
  };
  const orchSub = { id:"sub-1", code:"PE-999", title:"Auto sub-Line", status:"waiting", orchestratedBy:"PE-1", asksYou:false, stations:[] };

  const ui = loadLineUi({ line, files, lifecycle, subLines:[orchSub] });
  ui.mount();

  // Task 1 (routine Q&A + code file): Pic 3 icon bar replaces Accept, NOT counted in Needs you.
  const card1 = ui.document.querySelector("#lt-task-ask-1");
  assert.equal(card1.querySelector("[data-act='lt-accept']"), null, "Design 2 omits Accept on routine cards");
  assert.ok(card1.querySelector(".lt-act-bar [data-act='lt-thumb-rate'][data-rating='good']"), "routine Q&A offers Pic 3 thumbs rating");
  assert.equal(card1.querySelector("[data-act='lt-accept-output']"), null, "code file line.css never gets an Accept button");

  // Task 2 (5 design pages + app.js): all five sit in Spotlight + vertical selector rail; Pic 3 bar below result.
  const card2 = ui.document.querySelector("#lt-task-ask-2");
  assert.equal(card2.querySelectorAll(".lt-page-strip .lt-page-thumb").length, 5, "every alternative is directly openable");
  assert.equal(card2.querySelector(".lt-page-more"), null, "nothing to open first");
  assert.equal(card2.querySelector("[data-act='lt-decline-outputs']"), null, "no None of these beside outputs");
  assert.equal(card2.querySelector("[data-act='lt-accept-output']"), null, "no output carries its own Accept");
  assert.equal(card2.querySelector("[data-act='lt-accept']"), null, "Design 2 omits Accept on deliverable cards too");
  assert.ok(card2.querySelector(".lt-act-bar [data-act='lt-thumb-rate']"), "deliverable task shows Pic 3 action bar");

  // Right panel shows 1 pointer row ("Show" -> lt-goto), NOT duplicate Accept buttons.
  const m = ui.context.lineStepsModel(ui.proj, line);
  assert.equal(m.needs.decisions.length, 1, "only the design needs a decision");
  const briefHtml = ui.context.lineBriefHTML(ui.proj, line, m, lifecycle, { inDrawer:true });
  assert.match(briefHtml, /Needs you/);
  assert.match(briefHtml, /Pick a design \(5 options\)/);
  assert.match(briefHtml, /data-act="lt-goto"[^>]*>Show</);
  assert.doesNotMatch(briefHtml, /data-act="lt-accept-output"/, "right panel points; thread holds the Accept controls");

  const first = m.needs.decisions[0];
  m.needs.decisions = [first, { ...first, text:"Check onboarding" }, { ...first, text:"Choose a layout" }];
  const moreDecisions = ui.context.lineBriefHTML(ui.proj, line, m, lifecycle, { inDrawer:true });
  assert.match(moreDecisions, /Choose a layout/);
  assert.equal((moreDecisions.match(/data-act="lt-goto"/g) || []).length, 3);
});

test("Step 3: Server and UI 'None of these' persists declined without bad rating, offers Undo + 1-click recovery, and guards 2nd decline", async () => {
  // 3A. Server persistence check.
  const ctx = makeTempProject();
  try {
    const { project, service, store } = ctx;
    const { slug } = await service.createTopic(project, {
      text:"Design two onboarding screens",
      title:"Onboarding design",
      kinds:["ask", "work"],
      agent:"antigravity",
      start:false,
    });
    store.writeText(project, `works/${slug}/work-1.md`, [
      "---", `line: ${slug}`, "step: work-1", "who: @antigravity", "started: 2026-12-09 09:00", "ended: 2026-12-09 09:05", "---", "",
      "## Result", "Made two options.",
    ].join("\n"));
    store.writeText(project, `lines/${slug}.md`, store.readText(project, `lines/${slug}.md`).text.replace("[ ]", "[x]"));

    await service.act(project, slug, "review", {
      step:"work-1",
      reviewed:true,
      declined:true,
      declinedOutputs:[`files/${slug}/opt-a.html`, `files/${slug}/opt-b.html`],
    });
    const wDecl = service.lineFrom(project, store.scan(project).topics.find(t => t.slug === slug)).stations.find(s => s.id === "work-1");
    assert.equal(wDecl.reviewed, true, "declined task counts as reviewed");
    assert.equal(wDecl.declined, true, "declined flag persisted");
    assert.deepEqual(wDecl.declinedOutputs, [`files/${slug}/opt-a.html`, `files/${slug}/opt-b.html`]);
    assert.equal(wDecl.rating, undefined, "declining never auto-rates agent as bad");
    assert.equal(wDecl.chosenOutput, undefined);

    // Accepting after declining stores chosenOutputs list and clears declined.
    await service.act(project, slug, "review", {
      step:"work-1",
      reviewed:true,
      chosenOutput:`files/${slug}/opt-a.html`,
      chosenOutputs:[`files/${slug}/opt-a.html`],
      chosenOutputTitle:"Option A",
      autoRate:true,
      userScore:5,
      ratingNote:"you chose Option A as it was",
    });
    const wAcc = service.lineFrom(project, store.scan(project).topics.find(t => t.slug === slug)).stations.find(s => s.id === "work-1");
    assert.equal(wAcc.declined, undefined, "accepting clears declined");
    assert.equal(wAcc.chosenOutput, `files/${slug}/opt-a.html`);
    assert.deepEqual(wAcc.chosenOutputs, [`files/${slug}/opt-a.html`], "chosen outputs stored as path list for future multi-select/mix");
  } finally {
    ctx.cleanup();
  }

  // 3B. Client UI: 1st decline -> recovery card with chips + note + Undo, then 2nd consecutive decline -> guardrail.
  const slug = "onboard-ui";
  const makeDesignStations = (n, declined = false) => ([
    { id:`ask-${n}`, index:(n - 1) * 2, kind:"ask", text:`Design onboarding direction round ${n}`, when:`2026-12-09 09:0${n}`, files:[], pictures:[] },
    {
      id:`work-${n}`, index:(n - 1) * 2 + 1, kind:"work", label:`Work ${n}`, agent:"antigravity", state:"done", reviewed:declined, declined,
      ...(declined ? { declinedOutputs:[`files/${slug}/r${n}-a.html`, `files/${slug}/r${n}-b.html`] } : {}),
      when:`2026-12-09 09:1${n}`, out:`Round ${n} options.`,
      outputs:[
        { kind:"page", path:`files/${slug}/r${n}-a.html`, title:`R${n} Option A` },
        { kind:"page", path:`files/${slug}/r${n}-b.html`, title:`R${n} Option B` },
      ],
      files:[], pictures:[],
    },
  ]);
  const line = { id:slug, slug, title:"Onboarding UI", status:"done", topicPath:`lines/${slug}.md`, stations:makeDesignStations(1, false) };
  const files = [
    { path:`files/${slug}/r1-a.html`, title:"R1 Option A", kind:"page", mtime:101 },
    { path:`files/${slug}/r1-b.html`, title:"R1 Option B", kind:"page", mtime:102 },
  ];
  const lifecycle = {
    playbook:{ id:"design", name:"Design", stages:[{ id:"idea", name:"Idea" }, { id:"design", name:"Design" }] },
    nextSteps:PLAYBOOK_NEXT_STEPS.design,
    decisionRules:decisionRuleFor("design"),
  };
  const ui = loadLineUi({ line, files, lifecycle });
  ui.mount();

  assert.equal(ui.document.querySelector("[data-act='lt-decline-outputs']"), null, "no None of these beside outputs");
  await ui.ACT["lt-decline-outputs"](outputButton(ui, { line:slug, task:"ask-1", step:"work-1", steps:"work-1", paths:JSON.stringify([`files/${slug}/r1-a.html`, `files/${slug}/r1-b.html`]) }));

  const reviewCall = ui.calls.find(c => c.url.endsWith("/review"));
  assert.equal(reviewCall.body.declined, true);
  assert.deepEqual(reviewCall.body.declinedOutputs, [`files/${slug}/r1-a.html`, `files/${slug}/r1-b.html`]);
  assert.equal(reviewCall.body.autoRate, undefined, "decline does not auto-rate");
  assert.equal(ui.toasts.at(-1).msg, "Marked none chosen");
  assert.equal(ui.toasts.at(-1).opts?.label, "Undo", "toast includes 1-click Undo");

  // Next step card flips to 1-click recovery with chips + optional note input.
  const nextCard = ui.document.querySelector("#lpNext");
  assert.ok(nextCard && nextCard.classList.contains("is-decline"), "decline recovery Next step card appears immediately");
  assert.match(nextCard.textContent, /Try another direction/);

  // Toggle "Simpler" chip and type note, then 1-click recovery sends declined paths + preference + note!
  ui.ACT["lt-decline-chip"](nextCard.querySelector("[data-act='lt-decline-chip'][data-chip='Simpler']"));
  const noteInput = ui.document.querySelector("#lpNext .lt-decl-input");
  noteInput.value = "Too busy on the header";
  await ui.ACT["lt-next-go"](ui.document.querySelector("#lpNext [data-act='lt-next-go']"));
  assert.equal(ui.feedbacks.length, 1);
  assert.match(ui.feedbacks[0].text, /files\/onboard-ui\/r1-a\.html/);
  assert.match(ui.feedbacks[0].text, /Simpler/);
  assert.match(ui.feedbacks[0].text, /Too busy on the header/);

  // Right panel Decisions records the decline.
  const briefHtml = ui.context.lineBriefHTML(ui.proj, line, ui.context.lineStepsModel(ui.proj, line), lifecycle, { inDrawer:true });
  assert.match(briefHtml, /Decisions/);
  assert.match(briefHtml, /Declined all 2 options/);

  // Second consecutive decline -> guardrail ("Describe what you want" / "Go back to the plan").
  const line2 = {
    id:slug, slug, title:"Onboarding UI", status:"done", topicPath:`lines/${slug}.md`,
    stations:[...makeDesignStations(1, true), ...makeDesignStations(2, true)],
  };
  const ui2 = loadLineUi({ line:line2, files, lifecycle });
  ui2.mount();
  const next2 = ui2.document.querySelector("#lpNext");
  assert.ok(next2, "2nd consecutive decline shows guardrail card");
  assert.match(next2.textContent, /Describe what you want/);
  assert.match(next2.textContent, /Go back to the plan/);
});

test("Step 4: Accepting an intermediate output auto-suggests Next step with exact file path even with unreviewed Q&A, synced across thread and right panel", async () => {
  const slug = "shop-flow";
  const line = {
    id:slug,
    slug,
    title:"Shop checkout redesign",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      // Earlier unreviewed Q&A must NOT block the Next step!
      { id:"ask-1", index:0, kind:"ask", text:"What payment providers do we support?", when:"2026-12-08 10:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:false, when:"2026-12-08 10:02", out:"Stripe and Apple Pay.", files:[], pictures:[] },
      // Decision-worthy design task with NO agent-emitted work.next.
      { id:"ask-2", index:2, kind:"ask", text:"Design two checkout layouts", when:"2026-12-09 10:00", files:[], pictures:[] },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", agent:"antigravity", state:"done", reviewed:false,
        when:"2026-12-09 10:10", out:"Created Clean Shop and Compact Checkout.",
        outputs:[
          { kind:"page", path:`files/${slug}/clean-shop.html`, title:"Clean Shop" },
          { kind:"page", path:`files/${slug}/compact.html`, title:"Compact Checkout" },
        ],
        files:[], pictures:[],
      },
      // Follow-up side Q&A after the design task must NOT hide the chosen design!
      { id:"ask-3", index:4, kind:"ask", text:"Does Clean Shop support coupon codes?", when:"2026-12-09 10:15", files:[], pictures:[] },
      { id:"work-3", index:5, kind:"work", label:"Work 3", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 10:16", out:"Yes, inline right below the subtotal.", files:[], pictures:[] },
    ],
  };
  const files = [
    { path:`files/${slug}/clean-shop.html`, title:"Clean Shop", kind:"page", mtime:101 },
    { path:`files/${slug}/compact.html`, title:"Compact Checkout", kind:"page", mtime:102 },
  ];
  const lifecycle = {
    playbook:{ id:"feature", name:"Feature", stages:[{ id:"idea", name:"Idea" }, { id:"plan", name:"Plan" }, { id:"design", name:"Design" }, { id:"build", name:"Build" }, { id:"check", name:"Ready" }] },
    nextSteps:PLAYBOOK_NEXT_STEPS.feature,
    decisionRules:decisionRuleFor("feature"),
  };
  const ui = loadLineUi({ line, files, lifecycle });
  ui.mount();

  // A saved pick of "Clean Shop" on task 2.
  assert.equal(ui.document.querySelector("#lt-task-ask-2 .lt-page-acc"), null, "outputs carry no Accept of their own");
  await pickOutput(ui, { line:slug, task:"ask-2", step:"work-2", path:"files/shop-flow/clean-shop.html", title:"Clean Shop" });

  // Thread #lpNext appears immediately with the exact file path in its Ask!
  const nextCard = ui.document.querySelector("#lpNext");
  assert.ok(nextCard, "Next step appears immediately after choosing intermediate output despite unreviewed Q&As");
  const threadGo = nextCard.querySelector("[data-act='lt-next-go']");
  assert.match(threadGo.dataset.ask, /files\/shop-flow\/clean-shop\.html/, "Next step Ask carries exact chosen file path");

  // Right panel renders compact Next step row + real Decisions history ("Chose “Clean Shop”").
  const briefHtml = ui.context.lineBriefHTML(ui.proj, line, ui.context.lineStepsModel(ui.proj, line), lifecycle, { inDrawer:true });
  assert.match(briefHtml, /Next step/);
  assert.match(briefHtml, /Build the chosen design/);
  assert.match(briefHtml, /Chose “Clean Shop”/);

  // Right panel Start button sends directly (1 click, no composer prefill!) and Dismissal syncs both places.
  const panelWrap = ui.document.createElement("div");
  panelWrap.innerHTML = briefHtml;
  const panelGo = panelWrap.querySelector(".lb-next-go[data-act='lt-next-go']");
  assert.ok(panelGo, "right panel has direct 1-click Start button");
  await ui.ACT["lt-next-go"](panelGo);
  assert.equal(ui.feedbacks.length, 1);
  assert.match(ui.feedbacks[0].text, /files\/shop-flow\/clean-shop\.html/);

  // Dismiss via right panel '×' hides BOTH thread #lpNext and right panel Next step, and persists in localStorage.
  const panelOff = panelWrap.querySelector(".lb-next-off[data-act='lt-next-off']");
  ui.ACT["lt-next-off"](panelOff);
  assert.equal(ui.document.querySelector("#lpNext"), null, "Not now hides thread Next step");
  const briefAfterOff = ui.context.lineBriefHTML(ui.proj, line, ui.context.lineStepsModel(ui.proj, line), lifecycle, { inDrawer:true });
  assert.doesNotMatch(briefAfterOff, /lb-next-row/, "Not now hides right panel Next step");
  assert.ok(ui.lsData["penecho-next-dismissed"], "dismissal persists to localStorage");

  // Switching to the OTHER output ("Compact Checkout") refreshes Next step! (Task 2 stays open in conversation layout.)
  await pickOutput(ui, { line:slug, task:"ask-2", step:"work-2", path:"files/shop-flow/compact.html", title:"Compact Checkout" });
  const refreshedGo = ui.document.querySelector("#lpNext [data-act='lt-next-go']");
  assert.ok(refreshedGo, "choosing a different output refreshes dismissed Next step");
  assert.match(refreshedGo.dataset.ask, /files\/shop-flow\/compact\.html/);
});

test("Chosen-design implementation Asks are Build tasks without a recorded diff and clear the stale Next step", () => {
  for (const verb of ["Implement", "Build"]) {
    const slug = `chosen-design-${verb.toLowerCase()}`;
    const chosenPath = `files/${slug}/limits-prototype.html`;
    const line = {
      id:slug,
      slug,
      title:"Agent limits",
      status:"done",
      topicPath:`lines/${slug}.md`,
      stations:[
        { id:"ask-1", index:0, kind:"ask", text:"Design the agent limits page", when:"2026-12-09 12:00", files:[], pictures:[] },
        {
          id:"work-1", index:1, kind:"work", label:"Work 1", agent:"antigravity", state:"done", reviewed:true,
          when:"2026-12-09 12:10", out:"Created the limits prototype.", chosenOutput:chosenPath, chosenOutputTitle:"Limits Prototype",
          outputs:[{ kind:"page", path:chosenPath, title:"Limits Prototype" }], files:[], pictures:[],
        },
        {
          id:"ask-2", index:2, kind:"ask",
          text:`${verb} the chosen design “Limits Prototype” (${chosenPath}) in the app`,
          when:"2026-12-09 12:20", files:[], pictures:[],
        },
        {
          id:"work-2", index:3, kind:"work", label:"Work 2", agent:"antigravity", state:"done", reviewed:false,
          when:"2026-12-09 12:30", out:"Implemented the limits design in the app.", files:[], pictures:[],
        },
      ],
    };
    const lifecycle = {
      playbook:{ id:"feature", name:"Feature", stages:[{ id:"idea", name:"Idea" }, { id:"design", name:"Design" }, { id:"build", name:"Build" }] },
      nextSteps:PLAYBOOK_NEXT_STEPS.feature,
      decisionRules:decisionRuleFor("feature"),
    };
    const ui = loadLineUi({
      line,
      files:[{ path:chosenPath, title:"Limits Prototype", kind:"page", mtime:101 }],
      lifecycle,
    });
    ui.mount();
    const task = ui.context.lineStepsModel(ui.proj, line).tasks.find(t => t.id === "ask-2");
    assert.deepEqual({
      step:task.step,
      stage:task.stage,
      kind:task.kindLabel,
      next:ui.document.querySelector("#lpNext .lt-next-t")?.textContent || "",
    }, { step:"build", stage:"build", kind:"Build", next:"" }, verb);
  }
});

test("Work 4 & PE-1841 regressions: unified batch choice controls, chosen path primary over work.next, and finished Lines stay in left sidebar until marked reviewed", async () => {
  // 1. Mixed batch: 1 HTML prototype + 1 written direction -> one footer Accept, nothing beside the outputs.
  const slug = "checkout-mix";
  const calmPath = `files/${slug}/calm.html`;
  const docPath = `files/${slug}/editorial-direction.md`;
  const line = {
    id:slug,
    slug,
    title:"Checkout direction",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Propose two checkout directions (one prototype, one written brief)", when:"2026-12-09 10:00", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"antigravity", state:"done", reviewed:false,
        when:"2026-12-09 10:10", out:"Created Calm prototype and Editorial written direction.",
        next:[{ label:"Build checkout", ask:"Build the checkout prototype." }],
        outputs:[
          { kind:"page", path:calmPath, title:"Calm" },
          { kind:"document", path:docPath, title:"Editorial direction" },
        ],
        files:[], pictures:[],
      },
      { id:"ask-2", index:2, kind:"ask", text:"What typeface does Calm use?", when:"2026-12-09 10:15", files:[], pictures:[] },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", agent:"claude", state:"done", reviewed:false,
        when:"2026-12-09 10:16", out:"Inter for body and Newsreader for display.",
        next:[{ label:"Try another font", ask:"Try a geometric sans typeface instead." }],
        outputs:[],
        files:[], pictures:[],
      },
    ],
  };
  const files = [
    { path:calmPath, title:"Calm", kind:"page", mtime:101 },
    { path:docPath, title:"Editorial direction", kind:"document", mtime:102 },
  ];
  const lifecycle = {
    playbook:{ id:"feature", name:"Feature", stages:[{ id:"idea", name:"Idea" }, { id:"design", name:"Design" }, { id:"build", name:"Build" }] },
    nextSteps:PLAYBOOK_NEXT_STEPS.feature,
    decisionRules:decisionRuleFor("feature"),
  };

  const ui = loadLineUi({ line, files, lifecycle });
  // An earlier request is folded under the latest one; opening it brings its result back.
  vm.runInContext(`LINE_LIFE.openTasks.set("${slug}:ask-1", true);`, ui.context);
  ui.mount();

  const card1 = ui.document.querySelector("#lt-task-ask-1");
  // Design 2 replaces Accept with Pic 3 action bar and keeps outputs clean.
  assert.equal(card1.querySelector("[data-act='lt-accept']"), null, "Design 2 removes Accept from deliverable cards");
  assert.ok(card1.querySelector(".lt-act-bar [data-act='lt-thumb-rate'][data-step='work-1']"), "Pic 3 thumbs target work-1");
  assert.equal(card1.querySelector(".lt-page-acc, .lt-out-vote, [data-act='lt-decline-outputs']"), null, "no Accept or None of these beside outputs");

  // Before choosing Calm, Line IS To review (because work-1 has unreviewed deliverables).
  assert.equal(ui.context.LINE_STATUS.toReview(line), true);
  assert.equal(ui.context.LINE_STATUS.shownState(line), "review");

  // Choose Calm!
  await pickOutput(ui, { line:slug, task:"ask-1", step:"work-1", path:calmPath, title:"Calm" });

  // Blocker #2: Chosen output's follow-up stays primary in BOTH thread #lpNext and right-panel Brief despite work-1.next AND work-2.next (font Q&A)!
  const threadGo = ui.document.querySelector("#lpNext [data-act='lt-next-go']");
  assert.ok(threadGo, "thread Next step stays present after choosing Calm");
  assert.match(threadGo.dataset.ask, /files\/checkout-mix\/calm\.html/, "thread Start carries exact chosen path");
  assert.doesNotMatch(threadGo.dataset.ask, /geometric sans|Build the checkout prototype\./, "neither agent generic next nor later font Q&A displaces chosen path");

  const briefHtml = ui.context.lineBriefHTML(ui.proj, line, ui.context.lineStepsModel(ui.proj, line), lifecycle, { inDrawer:true });
  const briefWrap = ui.document.createElement("div");
  briefWrap.innerHTML = briefHtml;
  const briefGo = briefWrap.querySelector(".lb-next-go[data-act='lt-next-go']");
  assert.ok(briefGo, "Brief Next step has direct Start button");
  assert.match(briefGo.dataset.ask, /files\/checkout-mix\/calm\.html/, "Brief Start carries exact chosen path");
  await ui.ACT["lt-next-go"](briefGo);
  assert.equal(ui.feedbacks.length, 1);
  assert.match(ui.feedbacks[0].text, /files\/checkout-mix\/calm\.html/);

  // PE-1841: After choosing Calm, the unreviewed routine typeface Q&A (work-2) still keeps the Line in To review
  // so it stays in the left sidebar until the user marks the Line reviewed (user makes the final step),
  // while the right panel's Needs you list still stays calm and does not nag about routine Q&A.
  assert.equal(ui.context.LINE_STATUS.toReview(line), true, "unreviewed routine work keeps Line in To review until marked reviewed");
  assert.equal(ui.context.LINE_STATUS.shownState(line), "review", "Line shownState stays review so it remains on the left sidebar");
  assert.equal(ui.context.LINE_STATUS.canMarkReviewed(line), true, "user can make the final Mark reviewed step");
  assert.doesNotMatch(briefHtml, /What typeface/, "right panel Needs you still does not nag about routine Q&A");
  const headHtml = ui.context.lineHeadStatusHTML(line, ui.context.LINE_STATUS.lineState(line));
  assert.match(headHtml, /To review/, "Line header shows To review until reviewed");

  // Once the user marks work-2 reviewed too, the Line becomes reviewed/landed and leaves the left sidebar.
  const reviewedLine = {
    ...line,
    stations:line.stations.map(s => (s.id === "work-2" ? { ...s, reviewed:true } : s)),
  };
  assert.equal(ui.context.LINE_STATUS.toReview(reviewedLine), false, "no longer To review once all works are marked reviewed");
  assert.equal(ui.context.LINE_STATUS.lineReviewed(reviewedLine), true, "line counts as reviewed");
  assert.equal(ui.context.LINE_STATUS.shownState(reviewedLine), "landed", "reviewed Line transitions to landed");

  // Once a later build task actually runs, the chosen design follow-up is fulfilled and yields to build's next step.
  line.stations.push(
    { id:"ask-3", index:4, kind:"ask", text:`Build the chosen design “Calm” (${calmPath}) into the app`, when:"2026-12-09 10:20", files:[], pictures:[] },
    {
      id:"work-3", index:5, kind:"work", label:"Work 3", agent:"claude", state:"done", reviewed:false,
      when:"2026-12-09 10:30", out:"Implemented Calm checkout.", diff:{ add:120, del:10, files:3 },
      next:[{ label:"Run release check", ask:"Run acceptance checks on the built Calm checkout." }],
      outputs:[{ kind:"file", path:"src/checkout.js", title:"checkout.js" }],
      files:[], pictures:[],
    },
  );
  ui.mount();
  const afterBuildGo = ui.document.querySelector("#lpNext [data-act='lt-next-go']");
  assert.ok(afterBuildGo);
  assert.match(afterBuildGo.closest(".lt-next-row").textContent, /Run acceptance checks on the built Calm checkout\./, "the step shows the request Start sends");
  assert.equal(afterBuildGo.dataset.title, "Run release check", "once build runs, Next step advances to build's next step");
});

test("PE-1841: finished routine Lines stay on the left sidebar across server and browser until marked reviewed, and routine-accept setting is removed", async () => {
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  // Load railLineHidden directly from pages.js so the test verifies the real sidebar visibility filter.
  const pagesSrc = require("../helpers/source.js").source("apps/web/lines/pages.js");
  const railFnSrc = pagesSrc.match(/const RAIL_NOT_WORK[\s\S]*?function railLineHidden[\s\S]*?\n\}/)?.[0];
  assert.ok(railFnSrc, "extracted railLineHidden from pages.js");
  const railCtx = { LINE_STATUS };
  vm.createContext(railCtx);
  vm.runInContext(`${railFnSrc}\nthis.railLineHidden = railLineHidden;`, railCtx);

  const ctx = makeTempProject();
  try {
    const { project, service, store } = ctx;
    const { slug } = await service.createTopic(project, {
      text:"Fix typo in button label",
      title:"Fix button typo",
      kinds:["ask", "work"],
      agent:"claude",
      start:false,
    });
    store.writeText(project, `works/${slug}/work-1.md`, [
      "---", `line: ${slug}`, "step: work-1", "who: @claude", "started: 2026-12-09 09:00", "ended: 2026-12-09 09:02", "---", "",
      "## Result", "Fixed the typo in apps/web/lines/line.js.",
    ].join("\n"));
    const linePath = `lines/${slug}.md`;
    const updatedLine = store.readText(project, linePath).text
      .replace(/^status:\s*.*$/m, "status: done")
      .replace("[ ]", "[x]");
    store.writeText(project, linePath, updatedLine);

    const stateBefore = service.stateOf(project);
    const liveBefore = stateBefore.lines.find(l => l.slug === slug);
    const summaryBefore = service.summaryFrom(project, stateBefore).lines.find(l => l.id === slug);
    assert.ok(liveBefore && summaryBefore);

    // Unreviewed finished routine Line: both browser and server agree it is in 'review', reviewable, and NOT hidden on left panel.
    assert.equal(LINE_STATUS.shownState(liveBefore), "review");
    assert.equal(summaryBefore.shown, "review");
    assert.equal(LINE_STATUS.canMarkReviewed(liveBefore), true);
    assert.equal(summaryBefore.canReviewLine, true);
    assert.equal(LINE_STATUS.canUnreviewLine(liveBefore), false);
    assert.equal(summaryBefore.canUnreviewLine, false);
    assert.equal(railCtx.railLineHidden(liveBefore, LINE_STATUS.shownState(liveBefore)), false, "live unreviewed finished Line shows on left panel");
    assert.equal(railCtx.railLineHidden(summaryBefore, summaryBefore.shown), false, "server summary unreviewed finished Line shows on left panel");

    // Once user marks the Line reviewed, both browser and server transition to 'landed' and remove it from the left panel.
    await service.act(project, slug, "review-all", {});
    const stateAfter = service.stateOf(project);
    const liveAfter = stateAfter.lines.find(l => l.slug === slug);
    const summaryAfter = service.summaryFrom(project, stateAfter).lines.find(l => l.id === slug);
    assert.equal(LINE_STATUS.lineReviewed(liveAfter), true);
    assert.equal(LINE_STATUS.shownState(liveAfter), "landed");
    assert.equal(summaryAfter.shown, "landed");
    assert.equal(LINE_STATUS.canMarkReviewed(liveAfter), false);
    assert.equal(summaryAfter.canReviewLine, false);
    assert.equal(LINE_STATUS.canUnreviewLine(liveAfter), true);
    assert.equal(summaryAfter.canUnreviewLine, true);
    assert.equal(railCtx.railLineHidden(liveAfter, LINE_STATUS.shownState(liveAfter)), true, "reviewed Line is removed from left panel");
    assert.equal(railCtx.railLineHidden(summaryAfter, summaryAfter.shown), true, "reviewed summary Line is removed from left panel");
  } finally {
    ctx.cleanup();
  }

  // HOSTED_READ.menus includes Mark unreviewed so read-only views omit it.
  const hostedSrc = require("../helpers/source.js").source("apps/web/lines/hosted.js");
  assert.match(hostedSrc, /HOSTED_READ[\s\S]*?'Mark unreviewed'/);

  // The removed routine-accept setting must not exist anywhere in Settings, line-status, or line UI.
  for (const rel of ["apps/web/lines/settings.js", "packages/shared/line-status.js", "apps/web/lines/line.js", "apps/web/lines/i18n.js"]) {
    const src = require("../helpers/source.js").source(rel);
    assert.doesNotMatch(src, /penecho-accept-routine|prefAcceptRoutine|toggle-accept-routine|Ask me to accept routine results/i, `${rel} must not contain removed routine-accept setting`);
  }
});

test("Pic 3 thumbs up on a task with pages rates the agent's answer without picking a file", async () => {
  const slug = "two-pages";
  const line = {
    id:slug, slug, title:"Two pages", status:"done", topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Design two landing pages", when:"2026-12-09 10:00", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"antigravity", state:"done", reviewed:false,
        when:"2026-12-09 10:10", out:"Made A and B.",
        outputs:[
          { kind:"page", path:`files/${slug}/a.html`, title:"A" },
          { kind:"page", path:`files/${slug}/b.html`, title:"B" },
        ],
        files:[], pictures:[],
      },
    ],
  };
  const files = [
    { path:`files/${slug}/a.html`, title:"A", kind:"page", mtime:101 },
    { path:`files/${slug}/b.html`, title:"B", kind:"page", mtime:102 },
  ];
  const lifecycle = { playbook:{ id:"design", name:"Design", stages:[{ id:"design", name:"Design" }] }, nextSteps:PLAYBOOK_NEXT_STEPS.design, decisionRules:decisionRuleFor("design") };
  const ui = loadLineUi({ line, files, lifecycle });
  ui.mount();
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-1 .lt-page-strip .lt-page-box").length, 2, "both pages render as compact previews");
  const thumbUp = ui.document.querySelector("#lt-task-ask-1 .lt-act-bar [data-act='lt-thumb-rate'][data-rating='good']");
  assert.ok(thumbUp, "Pic 3 thumbs up is rendered below the result");
  await ui.ACT["lt-thumb-rate"](thumbUp);
  const rate = ui.calls.find(c => c.url.endsWith("/rate"));
  assert.ok(rate, "thumbs up calls /rate");
  assert.equal(rate.body.rating, "good");
  assert.equal(rate.body.chosenOutput, undefined, "no file is picked");
});
