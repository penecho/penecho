"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const { loadLineUi } = require("../helpers/line-page.js");

const http = require("node:http");
const { Store } = require("../../modules/projects/store.js");
const { Service } = require("../../modules/lines/service.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { BUILT_IN_PLAYBOOKS, PLAYBOOK_NEXT_STEPS, nextStepFor } = require("../../modules/skills/playbooks.js");
const { createLineGrouping } = require("../../modules/lines/line-grouping.js");

function makeTmpDir(prefix) {
  const base = path.join(__dirname, "../../.tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  return fs.mkdtempSync(path.join(base, prefix));
}

function makeTempProject() {
  const root = makeTmpDir("line-detail-redesign-");
  const stateDir = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  const agents = { available:() => [{ id:"antigravity", available:true }, { id:"claude", available:true }], get:id => ({ id, available:true }) };
  const service = new Service({ directory:stateDir, agents, autoWatch:false });
  const store = service.store;
  const project = store.create({ name:"Demo", docsPath });
  return { root, store, project, service, cleanup:() => { try { service.close?.(); } catch {} fs.rmSync(root, { recursive:true, force:true }); } };
}

// Outputs no longer carry their own Accept; earlier saved picks still flow through the same handler.
function pickOutput(ui, { line, task, step, path, title = "" }) {
  const el = ui.document.createElement("button");
  el.setAttribute("data-line", line); el.setAttribute("data-task", task); el.setAttribute("data-step", step);
  el.setAttribute("data-steps", step); el.setAttribute("data-path", path); el.setAttribute("data-title", title);
  return ui.ACT["lt-accept-output"](el);
}

test("playbooks.js defines nextStepFor for all 9 built-in playbooks and lifecycle exposes nextSteps", () => {
  for (const pb of BUILT_IN_PLAYBOOKS) {
    assert.ok(PLAYBOOK_NEXT_STEPS[pb.id], `PLAYBOOK_NEXT_STEPS has entry for ${pb.id}`);
    const keys = Object.keys(PLAYBOOK_NEXT_STEPS[pb.id]);
    assert.ok(keys.length >= 1, `${pb.id} has at least one stage transition`);
    const sample = nextStepFor(pb.id, keys[0]);
    assert.ok(sample && sample.title && sample.ask && sample.step, `${pb.id}.${keys[0]} has step, title, and ask`);
  }
  const grouping = createLineGrouping();
  const life = grouping.projectLineLifecycle({
    id:"gift-cards",
    title:"Gift cards for the cafe",
    stations:[{ id:"ask-1", kind:"ask", text:"Build a gift card buy page for customers" }],
  });
  assert.equal(life.playbook.id, "feature");
  assert.ok(life.nextSteps?.design?.title, "lifecycle includes nextSteps for the classified playbook");
});

test("server review action persists chosenOutput and auto-rates the LLM, and rate action accepts 1-5 userScore", async () => {
  const ctx = makeTempProject();
  try {
    const { project, service, store } = ctx;
    const { slug } = await service.createTopic(project, {
      text:"Design the buy page with two options",
      title:"Gift card buy page",
      kinds:["ask", "work"],
      agent:"antigravity",
      start:false,
    });
    const lineRel = `lines/${slug}.md`;
    const workRel = `works/${slug}/work-1.md`;
    const workMd = [
      "---",
      `line: ${slug}`,
      "step: work-1",
      "who: @antigravity",
      "started: 2026-12-09 09:40",
      "ended: 2026-12-09 09:45",
      "---",
      "",
      "## Result",
      "Created two interactive designs: Calm list and Card picker.",
      "",
    ].join("\n");
    store.writeText(project, workRel, workMd);
    // Mark Work 1 done in the line markdown (`## [ ] Work 1` -> `## [x] Work 1`).
    const rawLine = store.readText(project, lineRel).text.replace("[ ]", "[x]");
    store.writeText(project, lineRel, rawLine);

    // Accept output file with autoRate=true -> votes the LLM and records chosen output.
    await service.act(project, slug, "review", {
      step:"work-1",
      reviewed:true,
      chosenOutput:`files/${slug}/calm-list.html`,
      chosenOutputTitle:"Calm list",
      autoRate:true,
      userScore:5,
      ratingNote:"you chose Calm list as it was",
    });

    const scan1 = store.scan(project);
    const topic1 = scan1.topics.find(t => t.slug === slug);
    const line1 = service.lineFrom(project, topic1);
    const w1 = line1.stations.find(s => s.id === "work-1");
    assert.equal(w1.reviewed, true);
    assert.equal(w1.chosenOutput, `files/${slug}/calm-list.html`);
    assert.equal(w1.chosenOutputTitle, "Calm list");
    assert.equal(w1.rating, "good");
    assert.equal(w1.userScore, 5);
    assert.equal(w1.ratingNote, "you chose Calm list as it was");

    // Adjust rating to 4.0 -> stays good with userScore 4.
    await service.act(project, slug, "rate", { step:"work-1", score:4, note:"you set it" });
    const line2 = service.lineFrom(project, store.scan(project).topics.find(t => t.slug === slug));
    const w2 = line2.stations.find(s => s.id === "work-1");
    assert.equal(w2.rating, "good");
    assert.equal(w2.userScore, 4);
    assert.equal(w2.ratingNote, "you set it");

    // Adjust rating to 2.0 -> maps to bad with userScore 2.
    await service.act(project, slug, "rate", { step:"work-1", score:2, note:"missed mobile" });
    const line3 = service.lineFrom(project, store.scan(project).topics.find(t => t.slug === slug));
    const w3 = line3.stations.find(s => s.id === "work-1");
    assert.equal(w3.rating, "bad");
    assert.equal(w3.userScore, 2);

    // Reject out-of-range numeric score.
    await assert.rejects(
      () => service.act(project, slug, "rate", { step:"work-1", score:6 }),
      err => err.code === "BAD_RATING"
    );

    // Unaccept clears chosenOutput and auto-assigned rating when requested.
    await service.act(project, slug, "review", { step:"work-1", reviewed:false, clearChosen:true, clearAutoRating:true });
    const line4 = service.lineFrom(project, store.scan(project).topics.find(t => t.slug === slug));
    const w4 = line4.stations.find(s => s.id === "work-1");
    assert.equal(w4.reviewed, false);
    assert.equal(w4.chosenOutput, undefined);
    assert.equal(w4.rating, undefined);
    assert.equal(w4.userScore, undefined);
  } finally {
    ctx.cleanup();
  }
});

test("unsent Ask keeps its send and draft actions around a separate completion footer", () => {
  const ask = { id:"ask-1", kind:"ask", state:"todo", text:"Check this", unsent:true, canFinishUnsent:true };
  const line = { id:"draft", slug:"draft", stations:[ask] };
  const ui = loadLineUi({ line });
  ui.context.runSplit = () => '<button data-act="unsent-run">Run</button>';
  ui.context.pasteSplit = () => '<button data-act="unsent-context">Paste</button>';
  const view = ui.document.querySelector("#view");
  const render = () => { view.innerHTML = ui.context.unsentFoot(ui.proj, line, ask); };
  render();

  assert.ok(view.querySelector(".unsent-acts [data-act='unsent-run']"));
  assert.ok(view.querySelector(".unsent-acts [data-act='unsent-context']"));
  assert.ok(view.querySelector(".unsent-finish .unsent-finish-action.ghost"));
  assert.equal(view.querySelector(".unsent-acts").contains(view.querySelector("[data-act='unsent-finish']")), false);
  assert.ok(view.querySelector("footer [data-act='unsent-edit']"));
  assert.ok(view.querySelector("footer [data-act='unsent-drop']"));

  ui.proj.readOnly = true;
  render();
  assert.equal(Boolean(view.querySelector(".unsent-finish")), false);
  ui.proj.readOnly = false;

  line.closed = true;
  render();
  assert.match(view.textContent, /Reopen this Task to mark the Ask finished/);
  assert.equal(Boolean(view.querySelector("[data-act='unsent-finish'], [data-act='unsent-run'], [data-act='unsent-context']")), false);
});

test("completion keeps keyboard focus across saving, retry, and the finished result", async t => {
  const ask = { id:"ask-1", kind:"ask", state:"todo", text:"Check this", unsent:true, canFinishUnsent:true };
  const line = { id:"draft", slug:"draft", stations:[ask] };
  const ui = loadLineUi({ line });
  ui.context.availableAgents = () => [];
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  const view = ui.document.querySelector("#lpTasks");
  const paint = () => ui.context.paintLineLifecycle(ui.proj, line);
  let active = ui.document.body;
  Object.defineProperty(ui.document, "activeElement", { get:() => active.isConnected ? active : ui.document.body });
  t.mock.method(ui.context.window.HTMLElement.prototype, "focus", function () { active = this; });
  ui.context.refreshAfterChange = paint;
  let rejectSave, calls = 0;
  ui.context.act = async (_, verb, { step }) => {
    assert.equal(verb, "finish-unsent");
    assert.equal(step, ask.id);
    calls++;
    if (calls === 1) await new Promise((resolve, reject) => { rejectSave = reject; });
    Object.assign(ask, { unsent:false, finishedAsk:true, reviewed:true });
  };
  paint();
  const button = () => view.querySelector("[data-act='unsent-finish']");
  button().focus();
  const saving = ui.ACT["unsent-finish"](button());
  paint();
  assert.match(button().textContent, /Marking finished/);
  assert.equal(button().getAttribute("aria-disabled"), "true");
  assert.equal(active === button(), true);
  await ui.ACT["unsent-finish"](button());
  assert.equal(calls, 1);

  rejectSave(new Error("The Line changed. Refresh and try again."));
  await saving;
  assert.match(view.querySelector("[role='alert']").textContent, /The Line changed/);
  assert.match(button().textContent, /Try again/);
  assert.equal(active === button(), true);
  assert.equal(ask.unsent, true);
  await ui.ACT["unsent-finish"](button());
  assert.equal(calls, 2);
  assert.equal(Boolean(button()), false);
  const result = view.querySelector(".lp-ask-finished[tabindex='-1']");
  assert.match(result.textContent, /Finished & reviewed/);
  assert.equal(active === result, true);
});

test("manually completed Asks retain their own status in the Tasks view", () => {
  const line = { id:"draft", slug:"draft", status:"done", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"An earlier Ask" },
    { id:"ask-2", kind:"ask", state:"done", text:"Finished elsewhere", finishedAsk:true, reviewed:true },
    { id:"ask-3", kind:"ask", state:"todo", text:"Still unsent", unsent:true, canFinishUnsent:true },
  ] };
  const ui = loadLineUi({ line });
  ui.context.availableAgents = () => [];
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);
  assert.equal(ui.document.querySelector("#lpTasks [data-act='lt-history']"), null);
  const card = ui.document.querySelector("#lpTasks #lt-task-ask-2");
  assert.ok(card);
  assert.match(card.textContent, /Finished & reviewed/);
  vm.runInContext("LINE_LIFE.openTasks.set('draft:ask-2', true)", ui.context);
  ui.context.paintLineLifecycle(ui.proj, line);
  const open = ui.document.querySelector("#lpTasks #lt-task-ask-2");
  assert.match(open.querySelector(".lp-ask-finished").textContent, /Finished & reviewed/);
  assert.doesNotMatch(open.textContent, /Waiting to start/);
});

test("finished Work says its answer first, then its points, what is left, what was and was not checked, and its files", () => {
  const files = Array.from({ length:18 }, (_, i) => ({ path:`files/result/report-${i}.pdf` }));
  const result = [
    "The result summary is ready. The report is one click away.",
    "", "**Changed:**",
    ...Array.from({ length:6 }, (_, i) => `- Change ${i + 1} is available.`),
    "", "### Left",
    "- Confirm the release window.",
    "", "**Checked:**", "- ✓ Browser navigation passed.", "14,280 tests passed.",
    "", "**Not checked:**", "- Screen-reader speech on a real device.",
    "", "### Files", ...files.map(f => `- [Report](/fixture/${f.path})`),
  ].join("\n");
  const work = { id:"work-1", kind:"work", state:"done", agent:"codex", out:result, diff:{ add:84, del:19 },
    detail:"works/result/work-1.md", pictures:[], outputs:files.slice(0, 12).map(f => ({ kind:"document", path:f.path })) };
  const line = { id:"result", slug:"result", status:"done", branch:"1.5.2",
    stations:[{ id:"ask-1", kind:"ask", state:"done", text:"Show the result" }, work] };
  const ui = loadLineUi({ line, files });
  ui.context.linkedPath = (_from, href) => href.replace(/^\/fixture\//, "");
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);
  const row = () => ui.document.querySelector("#lt-task-ask-1");
  const verdict = row().querySelector(".lt-res-head");
  assert.ok(verdict, "visible verdict in the open card");
  assert.equal(verdict.textContent, "The result summary is ready.", "the first sentence leads");
  assert.equal(verdict.localName, "button");
  assert.equal(verdict.dataset.act, "line-work");
  assert.equal(verdict.dataset.step, work.id);
  assert.equal(verdict.getAttribute("aria-controls"), "lpPanel");
  assert.equal(verdict.hasAttribute("title"), false, "hovering the summary does not show a Details tooltip");
  assert.equal(row().querySelector(".ln-body").textContent, "The report is one click away.");
  assert.match(row().querySelector(".lt-jhead.is-direct").textContent, /Codex[\s\S]*\+84 −19/);
  assert.deepEqual([...row().querySelectorAll(".lt-res-points li")].map(x => x.textContent), Array.from({ length:6 }, (_, i) => `Change ${i + 1} is available.`));
  assert.match(row().querySelector(".lt-res-left").textContent, /Confirm the release window/);
  assert.equal(row().querySelectorAll(".lt-out-open").length, 18, "every saved file has a direct viewer link");
  assert.equal((ui.context.panelResultFilesHTML(ui.proj, line, work).match(/class="lt-out-chip/g) || []).length, 18);
  assert.match(row().querySelector(".lt-proof").textContent, /Browser navigation passed/);
  assert.match(row().querySelector(".lt-proof").textContent, /14,280 tests passed/);
  assert.match(row().querySelector(".lt-not").textContent, /Screen-reader speech on a real device/, "nothing to open first");
  assert.equal(row().querySelector(".lt-details-btn"), null);
  assert.equal(row().querySelector(".lt-row-head"), null, "the latest request never folds");

  ui.context.replaceMarkdownLinks = s => String(s ?? "");
  ui.context.fillPanel = (p, l, s) => { ui.context.syncPanelHelpers(p, l, s); };
  ui.ACT[verdict.dataset.act](verdict);
  const panel = ui.document.querySelector("#lpPanel");
  assert.equal(panel.hidden, false);
  assert.equal(panel.dataset.step, work.id);
  assert.equal(verdict.getAttribute("aria-pressed"), "true");
  ui.ACT[verdict.dataset.act](verdict);
  assert.equal(panel.hidden, true);
  assert.equal(verdict.getAttribute("aria-pressed"), "false");
});

test("result cards handle short, running, stopped, accepted, archived, and empty states", () => {
  const ask = { id:"ask-1", kind:"ask", state:"done", text:"Show the result" };
  const work = { id:"work-1", kind:"work", state:"done", agent:"codex", out:"A short answer.", pictures:[] };
  const render = (station, changes = {}) => {
    const line = { id:"result", slug:"result", status:"done", stations:station ? [ask, station] : [], ...changes };
    const ui = loadLineUi({ line });
    ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
    ui.context.paintLineLifecycle(ui.proj, line);
    return ui.document.querySelector("#lpTasks");
  };
  const short = render(work);
  assert.equal(short.querySelector(".lt-res-head").textContent, work.out);
  assert.equal(short.querySelector(".lt-res-status, .lt-res-points, .lt-res-left"), null);
  assert.equal(short.querySelector("button.lt-res-head")?.dataset.step, work.id);
  assert.equal(short.querySelector(".lt-details-btn"), null);
  const noReport = render({ ...work, out:"" });
  assert.equal(noReport.querySelector("button.lt-res-head")?.dataset.step, work.id, "completed Work without a summary still opens");
  const running = render({ ...work, state:"active", out:"", now:"Checking the rendered page", stopOne:true }, { status:"working", running:true });
  assert.equal(running.querySelector(".ln-run.is-live .ln-say"), null);
  assert.equal(running.querySelector("[data-act='work-stop']"), null, "the Stop in the head is enough for one agent");
  assert.equal(running.querySelector(".ln-run [data-act='line-work']").dataset.step, work.id, "its row opens Details");
  const stopped = render({ ...work, state:"error", stopWhy:"limit", out:"Saved partial results." }, { status:"stopped" });
  assert.match(stopped.querySelector(".lt-errline").textContent, /hit its usage limit/);
  assert.equal(stopped.querySelector(".ln-body").textContent, "Saved partial results.");
  const youStopped = render({ ...work, state:"off", off:"stopped", reviewed:false, out:"" }, { status:"stopped" });
  assert.ok(youStopped.querySelector(".ln-stop .ln-gl.is-none"), "what you stopped yourself is said, without an alarm");
  assert.equal(youStopped.querySelector(".lt-errline"), null, "and is not an error");
  assert.ok(stopped.querySelector(".lt-acts [data-act='carry-on'], .lt-acts [data-act='resend-work'], .lt-acts [data-verb='retry']"));
  const accepted = render({ ...work, reviewed:true, rating:"good", userScore:4.5 });
  assert.equal(accepted.querySelector("[data-act='lt-accept']"), null, "Design 2 removes the Accept button");
  assert.ok(accepted.querySelector(".lt-act-bar [data-act='lt-thumb-rate'][data-rating='good'].is-good"), "saved positive rating highlights thumbs up in Pic 3 action bar");
  assert.ok(accepted.querySelector(".lt-act-bar [data-act='lt-copy-result']"), "Pic 3 action bar includes Copy");
  assert.equal(accepted.querySelector(".lt-act-bar [data-act='lt-speak-result']"), null);
  const archived = render(work, { archived:true });
  assert.equal(archived.querySelector("button.lt-res-head")?.dataset.step, work.id);
  assert.equal(archived.querySelector("[data-act='lt-accept'], [data-act='lt-thumb-rate']"), null);
  const empty = render(null);
  assert.match(empty.querySelector(".lt-empty").textContent, /Nothing on this Task yet/);
  assert.equal(empty.querySelectorAll(".lt-starts button").length, 3);
});

const earlierRunCases = [
  ["an errored attempt carried on by another agent", { state:"error", why:"Stopped at the usage limit." }],
  ["a saved stopped attempt carried on by another agent", { state:"off", off:"stopped" }],
  ["an earlier successful run", { state:"done" }],
];
for (const [earlierCase, earlierState] of earlierRunCases) {
  test(`the latest successful Work is shown after ${earlierCase}`, () => {
    const first = { id:"work-1", kind:"work", agent:"codex", out:"The first attempt saved its report.", pictures:[], ...earlierState };
    const last = { id:"work-2", kind:"work", agent:"claude", state:"done", out:"The final result is ready.", pictures:[] };
    if (first.state !== "done") last.insteadOf = first.id;
    const opinion = { id:"work-3", kind:"work", agent:"codex", state:"done", out:"The second opinion is complete.", pictures:[],
      challenge:{ role:"brief", work:last.id } };
    const review = { id:"work-4", kind:"review", agent:"codex", state:"done", out:"The review is complete.", pictures:[] };
    const line = { id:"result", slug:"result", status:"done", stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Show the result" }, first, last, opinion, review,
    ] };
    const ui = loadLineUi({ line });
    ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
    ui.context.paintLineLifecycle(ui.proj, line);
    const row = () => ui.document.querySelector("#lt-task-ask-1");
    assert.equal(row().querySelector(".lt-res-head")?.textContent, last.out);
    assert.equal(row().querySelector(".lt-errline"), null);
    assert.equal(row().querySelector("button.lt-res-head").dataset.step, last.id);
    const steps = [...row().querySelectorAll(".ln-run > .ln-bd > [data-act='line-work']")];
    assert.deepEqual(steps.map(el => el.dataset.step).slice(0, 2), [first.id, last.id], "every agent that worked has its own row, with its own Details");
    if (first.state === "done") assert.match(steps[0].textContent, /The first attempt saved its report/);
    else assert.ok(steps[0].closest(".ln-run").querySelector(".ln-gl.is-stop"));

    // A folded request says the same answer.
    const t = vm.runInContext("lineStepsModel", ui.context)(ui.proj, line).tasks[0];
    const folded = ui.document.createElement("div");
    folded.innerHTML = ui.context.lineTaskCardHTML(ui.proj, line, t, false, { latest:false });
    assert.equal(folded.querySelector(".lt-row-sum .ln-say").textContent, last.out);
    assert.equal(folded.querySelector(".lt-row-sum").dataset.step, last.id);
  });
}

test("a finished workflow promotes its result and keeps skipped steps unavailable", () => {
  const draft = { kind:"page", path:"files/flow/draft.html", title:"Draft page" };
  const result = { kind:"page", path:"files/flow/result.html", title:"Final page" };
  const first = { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"codex", out:"The plan is ready.", pictures:[], outputs:[draft] };
  const last = { id:"work-2", kind:"work", label:"Work 2", state:"done", agent:"codex", out:"The feature is ready.", pictures:[], outputs:[result] };
  const line = { id:"flow", slug:"flow", status:"done", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Build and check" }, first, last,
  ], workflow:{ state:"done", resultStepId:last.id, steps:[
    { id:"plan", name:"Plan", state:"done", workId:first.id },
    { id:"build", name:"Build & test", state:"done", workId:last.id },
    { id:"fix", name:"Fix", state:"skipped" },
  ] } };
  const ui = loadLineUi({ line, files:[draft, result] });
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);
  const row = () => ui.document.querySelector("#lt-task-ask-1");
  assert.equal(row().querySelector(".lt-res-head").textContent, last.out);
  assert.equal(row().querySelector("button.lt-res-head").dataset.step, last.id);
  assert.equal(row().querySelector(".lt-details-btn"), null);
  assert.deepEqual([...row().querySelectorAll(".wf-step-row .ln-nm")].map(x => x.textContent), ["Plan", "Build & test", "Fix"]);
  assert.ok(row().querySelector(".wf-step-row.is-skip .ln-row:not(button)"), "a skipped step opens nothing");
  assert.equal(row().querySelector(".wf-step-row .lt-page-strip"), null);
  assert.deepEqual([...row().querySelectorAll(".lt-page-thumb")].map(b => b.dataset.path), [result.path]);
  const nav = ui.context.panelStepNavHTML(line, last);
  assert.match(nav, /data-act="panel-work-prev"[^>]*data-step="work-1"/);
  assert.match(nav, /data-act="panel-work-next"[^>]*disabled/, "a skipped next step stays unavailable");
});

test("the Line page shows earlier and latest turns in conversation order, shows page previews and outputs, and has one Accept, the rating and the next steps", async () => {
  const slug = "gift-cards";
  const line = {
    id:slug,
    slug,
    title:"Gift cards for the cafe",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Plan the gift cards feature", when:"2026-12-08 09:00", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:true,
        rating:"good", userScore:5, ratingNote:"accepted as it was",
        when:"2026-12-08 09:10", out:"Three parts: buy page, email code, redeem screen.",
        outputs:[{ kind:"document", path:`files/${slug}/plan.md`, title:"Gift card plan" }],
        files:[], pictures:[],
      },
      { id:"ask-2", index:2, kind:"ask", text:"Design the buy page with two directions", when:"2026-12-09 09:40", files:[], pictures:[] },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", agent:"antigravity", state:"done", reviewed:false,
        when:"2026-12-09 09:50", out:"Two interactive directions for the buy page.",
        next:[{ label:"Compare cafe gift cards", ask:"Research how three cafes sell gift cards online" }, { label:"Build Calm list", ask:"Build the Calm list design into the app" }],
        outputs:[
          { kind:"page", path:`files/${slug}/calm-list.html`, title:"Calm list" },
          { kind:"page", path:`files/${slug}/card-picker.html`, title:"Card picker" },
          { kind:"document", path:`files/${slug}/notes.md`, title:"Design notes" },
        ],
        files:[], pictures:[],
      },
    ],
  };
  const files = [
    { path:`files/${slug}/plan.md`, title:"Gift card plan", mtime:100 },
    { path:`files/${slug}/calm-list.html`, title:"Calm list", kind:"page", mtime:200 },
    { path:`files/${slug}/card-picker.html`, title:"Card picker", kind:"page", mtime:201 },
    { path:`files/${slug}/notes.md`, title:"Design notes", mtime:202 },
  ];
  const lifecycle = {
    playbook:{ id:"feature", name:"Feature", stages:[{ id:"idea", name:"Idea" }, { id:"plan", name:"Plan" }, { id:"design", name:"Design" }, { id:"build", name:"Build" }, { id:"check", name:"Ready" }] },
    nextSteps:PLAYBOOK_NEXT_STEPS.feature,
  };
  const ui = loadLineUi({ line, files, lifecycle });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  vm.runInContext(`LINE_LIFE.cache.set(lineLifecycleKey(project(), project().lines[0]), { data:${JSON.stringify(lifecycle)}, rev:"r1", at:Date.now(), pending:false });`, ui.context);
  ui.context.paintLineLifecycle(ui.proj, line);

  // 1. Both turns are open in conversation order with multi-day dividers; direct turns lead with top attribution header.
  const days = [...ui.document.querySelectorAll("#lpTasks .lt-day")].map(el => el.textContent.trim());
  assert.equal(days.length, 2, "multi-day Line renders centered day dividers");
  const earlierRow = ui.document.querySelector("#lt-task-ask-1");
  assert.ok(earlierRow && earlierRow.classList.contains("is-open"), "accepted task 1 stays open in conversation layout");
  assert.match(earlierRow.querySelector(".ln-ask").textContent, /Plan the gift cards feature/);
  assert.ok(earlierRow.querySelector(".lt-jhead.is-direct button.lt-jhead-l.lt-jhead-hit[data-act='line-work']"), "earlier direct turn leads with clickable top attribution header");
  assert.equal(earlierRow.querySelector(".lt-jhead.is-direct .lt-time-link"), null, "redundant right-side detail link is removed");
  assert.match(earlierRow.querySelector(".lt-res .ln-lead").textContent, /Three parts: buy page, email code, redeem screen/);
  assert.match(earlierRow.querySelector(".lt-out-line")?.textContent || "", /Gift card plan/);

  // 2. Two HTML pages render as compact cards; Pic 3 action bar replaces Accept below the result.
  const openRow = ui.document.querySelector("#lt-task-ask-2");
  assert.ok(openRow && openRow.classList.contains("is-open"), "unreviewed task 2 opens automatically");
  const pageBoxes = [...openRow.querySelectorAll(".lt-page-strip .lt-page-box")];
  assert.equal(pageBoxes.length, 2, "both HTML outputs of the final Work render as compact preview cards");
  assert.ok(pageBoxes[0].querySelector(".lt-page-thumb[data-act='open-page'] .fl-page-preview[data-page-url]"), "page box has live preview thumbnail that opens full page on click");
  assert.equal(openRow.querySelector("[data-act='lt-accept-output']"), null, "page preview boxes carry no Accept of their own");
  assert.equal(openRow.querySelector("[data-act='lt-decline-outputs']"), null, "no None of these beside outputs");
  assert.equal(openRow.querySelector("[data-act='lt-accept']"), null, "Design 2 removes the Accept button");
  assert.ok(openRow.querySelector(".lt-act-bar [data-act='lt-thumb-rate'][data-rating='good']"), "Pic 3 icon bar provides rating controls");

  // 3. Single-line key outputs for non-page files, open only.
  const outLine = openRow.querySelector(".lt-out-line");
  assert.ok(outLine, "non-page key outputs render in single-line .lt-out-line strip");
  assert.equal(outLine.querySelector(".lt-out-vote"), null, "key output pills carry no Accept");

  // The agent's own next steps show before any Accept: the person may dig further first.
  const earlyNext = ui.document.querySelector("#lpNext");
  assert.ok(earlyNext, "Next-step card shows as soon as the Work ends, accepted or not");
  assert.deepEqual([...earlyNext.querySelectorAll("[data-act='lt-next-go']")].map(b => b.dataset.title), ["Compare cafe gift cards", "Build Calm list"]);
  assert.deepEqual([...earlyNext.querySelectorAll(".lt-next-row .lt-next-rt")].map(e => e.textContent), ["Compare cafe gift cards", "Build Calm list"], "each step shows its name on its own row");
  assert.equal(earlyNext.querySelectorAll(".lt-next-ask").length, earlyNext.querySelectorAll("[data-act='lt-next-go']").length, "each step shows the request Start sends");
  assert.doesNotMatch(earlyNext.textContent, /Design the screens|Auto picks/, "no playbook guess beside the agent's steps");

  // 4. An earlier saved pick of "Calm list" -> persists review + chosenOutput + autoRate, shows Chosen strip & Next-step card!
  await pickOutput(ui, { line:slug, task:"ask-2", step:"work-2", path:`files/${slug}/calm-list.html`, title:"Calm list" });
  const reviewCall = ui.calls.find(c => c.url.endsWith("/review"));
  assert.ok(reviewCall, "accepting output calls /review");
  assert.equal(reviewCall.body.chosenOutput, `files/${slug}/calm-list.html`);
  assert.equal(reviewCall.body.chosenOutputTitle, "Calm list");
  assert.equal(reviewCall.body.autoRate, true);
  assert.equal(reviewCall.body.userScore, 5);
  assert.match(ui.toasts.at(-1), /Accepted “Calm list” · Antigravity rated 5\.0/);

  // The pick is said at the result itself.
  assert.match(ui.document.querySelector("#lt-task-ask-2 .lt-kept").textContent, /Chosen\s*Calm list/);

  // Accepting a deliverable promotes the chosen output's next step (carrying its exact file path) to primary.
  const nextCard = ui.document.querySelector("#lpNext");
  assert.ok(nextCard, "Next-step card stays after Accept");

  // One click sends the chosen output's follow-up Ask carrying the exact accepted file path.
  await ui.ACT["lt-next-go"](nextCard.querySelector("[data-act='lt-next-go']"));
  assert.equal(ui.feedbacks.length, 1);
  assert.match(ui.feedbacks[0].text, /files\/gift-cards\/calm-list\.html/);

  // The latest result stays open after picking, with Pic 3 thumbs rating beside it.
  assert.ok(ui.document.querySelector("#lt-task-ask-2").classList.contains("is-open"));
  const badBtn = ui.document.querySelector("#lt-task-ask-2 [data-act='lt-thumb-rate'][data-rating='bad']");
  assert.ok(badBtn, "Pic 3 action bar offers thumbs rating");
  await ui.ACT["lt-thumb-rate"](badBtn);
  const rateCall = ui.calls.find(c => c.url.endsWith("/rate"));
  assert.ok(rateCall, "clicking thumbs down calls /rate");
  assert.equal(rateCall.body.rating, "bad");
  assert.ok(ui.document.querySelector("#lt-task-ask-2 .lt-fb-tray"), "thumbs down opens inline quick-feedback tray");
});

test("the Work preview grid shows compact, directly openable cards, including in folded results", async () => {
  const slug = "canvas-explorer";
  const explorerPath = `files/${slug}/pricing.explorer.html`;
  const pngPath = `files/${slug}/pricing.png`;
  const canvasSource = `files/${slug}/pricing.penecho.json`;
  const diagramPng = `files/${slug}/flow.png`;
  const diagramSource = `files/${slug}/flow.penecho.json`;
  const imagePath = `files/${slug}/reference.png`;
  const line = {
    id:slug,
    slug,
    title:"Interactive pricing explorer",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Design an interactive pricing explorer on canvas", when:"2026-12-09 10:00", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"antigravity", state:"done", reviewed:false,
        when:"2026-12-09 10:05", out:"Built an interactive pricing explorer and a flow diagram.",
        outputs:[{ kind:"page", path:explorerPath, title:"Pricing Explorer" }, { kind:"picture", path:imagePath, title:"Reference image" }],
        files:[],
        pictures:[
          { path:pngPath, title:"Pricing Explorer" },
          { path:diagramPng, title:"Flow Diagram" },
        ],
      },
    ],
  };
  const files = [
    { path:explorerPath, title:"Pricing Explorer", kind:"page", mtime:101 },
    { path:pngPath, title:"Pricing Explorer", kind:"picture", mtime:102 },
    { path:canvasSource, title:"Pricing Explorer", kind:"canvas", mtime:102 },
    { path:diagramPng, title:"Flow Diagram", kind:"picture", mtime:103 },
    { path:diagramSource, title:"Flow Diagram", kind:"canvas", mtime:103 },
    { path:imagePath, title:"Reference image", kind:"picture", mtime:104 },
  ];
  const pictures = [
    { path:pngPath, source:canvasSource, title:"Pricing Explorer", hasPicture:true },
    { path:diagramPng, source:diagramSource, title:"Flow Diagram", hasPicture:true },
  ];
  const ui = loadLineUi({ line, files, pictures });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const openRow = ui.document.querySelector("#lt-task-ask-1");
  assert.ok(openRow.classList.contains("is-open"), "unreviewed task starts open");
  assert.equal(openRow.querySelectorAll(".lt-out-line .lt-out-pill").length, 0, "Canvas .explorer.html is NOT demoted to a file pill");

  const boxes = [...openRow.querySelectorAll(".lt-page-strip .lt-page-box")];
  const thumbs = boxes.map(box => box.querySelector(".lt-page-thumb"));
  assert.deepEqual(thumbs.map(t => t.dataset.path), [explorerPath, imagePath, diagramPng]);
  assert.deepEqual(thumbs.map(t => t.dataset.act), ["open-page", "preview-asset", "preview-asset"]);
  assert.deepEqual(boxes.map(t => t.querySelector(".lt-page-foot").textContent.trim()), ["Pricing Explorer", "Reference image", "Flow Diagram"]);
  const expThumb = thumbs[0];
  assert.equal(expThumb.getAttribute("aria-label"), "Open Pricing Explorer");
  assert.equal(expThumb.getAttribute("title"), "Pricing Explorer");
  assert.ok(expThumb.querySelector("img")?.getAttribute("src")?.includes(encodeURIComponent(pngPath)));
  assert.equal(boxes[0].querySelector("[data-act='open-canvas']")?.dataset.canvas, canvasSource);
  assert.equal(boxes[2].querySelector("[data-act='open-canvas']")?.dataset.canvas, diagramSource);

  // Folded results stay compact using .lt-page-strip.
  const taskModel = () => vm.runInContext("lineStepsModel", ui.context)(ui.proj, line).tasks[0];
  const folded = ui.document.createElement("div");
  folded.innerHTML = ui.context.lineTaskCardHTML(ui.proj, line, taskModel(), false, { latest:false });
  assert.deepEqual([...folded.querySelectorAll(".ln-was .lt-page-thumb")].map(b => b.dataset.path), [explorerPath, imagePath, diagramPng]);
  assert.deepEqual([...folded.querySelectorAll(".ln-was .lt-page-foot")].map(b => b.textContent.trim()), ["Pricing Explorer", "Reference image", "Flow Diagram"]);
  assert.equal(folded.querySelector(".ln-was .lt-out-chip"), null, "the preview replaces the duplicate visual file chip");

  // Accepting the Canvas explorer records the .explorer.html path and both views mark it chosen.
  await pickOutput(ui, { line:line.id, task:"ask-1", step:"work-1", path:explorerPath });
  const reviewCall = ui.calls.find(c => c.url.endsWith("/review"));
  assert.equal(reviewCall.body.chosenOutput, explorerPath);
  const chosenBox = ui.document.querySelector("#lt-task-ask-1 .lt-page-box.is-chosen");
  assert.ok(chosenBox.querySelector(".lt-page-chosen"));
  assert.equal(openRow.querySelectorAll(".lt-page-box.is-dim").length, 2);
  assert.equal(chosenBox.querySelector(".lt-page-thumb").dataset.path, explorerPath);
  folded.innerHTML = ui.context.lineTaskCardHTML(ui.proj, line, taskModel(), false, { latest:false });
  const chosenPreview = folded.querySelector(".ln-was .lt-page-box.is-chosen .lt-page-thumb");
  assert.ok(chosenPreview, "folded row shows the chosen Canvas preview");
  assert.equal(chosenPreview.dataset.act, "open-page");
  assert.equal(chosenPreview.dataset.path, explorerPath);
});

test("all saved visual outputs are directly openable and an empty preview grid is omitted", () => {
  const slug = "many-outputs";
  const outputs = Array.from({ length:8 }, (_, i) => ({ kind:"page", path:`files/${slug}/page-${i}.html`, title:`Page ${i + 1}` }));
  const line = { id:slug, slug, title:"Many outputs", topicPath:`lines/${slug}.md`, stations:[] };
  const ui = loadLineUi({ line, files:outputs.map(o => ({ ...o, mtime:100 })) });
  const render = vm.runInContext("(p, line, outputs) => outputPreviewGridHTML(p, line, { id:'ask-1' }, outputs, 'work-1')", ui.context);
  assert.equal(render(ui.proj, line, []), "");
  const host = ui.document.createElement("div");
  host.innerHTML = render(ui.proj, line, outputs.map(o => ({ ...o, isPage:true })));
  assert.deepEqual([...host.querySelectorAll(".lt-page-strip .lt-page-thumb")].map(b => b.dataset.path), outputs.map(o => o.path));
  assert.equal(host.querySelector(".lt-page-more"), null);
});

test("code-folder HTML pages get compact preview boxes locally, retain safe open-output action, and serve sandboxed local-only HTTP previews", async () => {
  const slug = "code-proto";
  const absHtml = "/repo/prototypes/checkout.html";
  const line = {
    id:slug,
    slug,
    title:"Checkout prototype",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Make a standalone checkout prototype", when:"2026-12-09 10:10", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:false,
        when:"2026-12-09 10:15", out:"Created checkout prototype in code folder.",
        outputs:[{ kind:"page", path:absHtml, code:true, title:"Checkout Prototype" }],
        files:[], pictures:[],
      },
    ],
  };

  // Local client: renders compact preview box with local preview-output iframe URL and safe open-output action.
  const localUi = loadLineUi({ line, thisComputer:true });
  localUi.document.getElementById("view").innerHTML = localUi.context.lineHTML(localUi.proj, localUi.S.route);
  localUi.context.paintLineLifecycle(localUi.proj, line);

  const openRow = localUi.document.querySelector("#lt-task-ask-1");
  assert.equal(openRow.querySelectorAll(".lt-out-line .lt-out-pill").length, 0, "code-folder HTML page is NOT demoted to a file pill");
  const boxes = [...openRow.querySelectorAll(".lt-page-strip .lt-page-box")];
  assert.equal(boxes.length, 1, "single code-folder HTML page renders as a compact preview card");
  const thumb = boxes[0].querySelector(".lt-page-thumb");
  assert.equal(thumb.dataset.act, "open-output", "retains safe open-output action");
  assert.equal(thumb.dataset.code, "1");
  assert.equal(thumb.dataset.topic, slug);
  assert.equal(thumb.dataset.step, "work-1");
  assert.equal(thumb.dataset.path, absHtml);
  const preview = thumb.querySelector(".fl-page-preview");
  assert.ok(preview, "local client mounts iframe preview box");
  assert.equal(
    preview.dataset.pageUrl,
    `/api/lines/projects/p1/topics/${slug}/preview-output?step=work-1&path=${encodeURIComponent(absHtml)}`
  );

  // A saved pick of the code page persists its path and its folded preview retains safe open-output.
  assert.equal(boxes[0].querySelector(".lt-page-acc"), null, "code page box carries no Accept of its own");
  await pickOutput(localUi, { line:slug, task:"ask-1", step:"work-1", path:absHtml });
  const reviewCall = localUi.calls.find(c => c.url.endsWith("/review"));
  assert.equal(reviewCall.body.chosenOutput, absHtml);
  const t1 = vm.runInContext("lineStepsModel", localUi.context)(localUi.proj, line).tasks[0];
  const folded = localUi.document.createElement("div");
  folded.innerHTML = localUi.context.lineTaskCardHTML(localUi.proj, line, t1, false, { latest:false });
  const foldedChip = folded.querySelector(".lt-page-box.is-chosen .lt-page-thumb");
  assert.equal(foldedChip.dataset.act, "open-output");
  assert.equal(foldedChip.dataset.code, "1");

  // Remote client: renders preview box fallback icon without requesting local-only preview iframe.
  const remoteLine = JSON.parse(JSON.stringify(line));
  const remoteUi = loadLineUi({ line:remoteLine, thisComputer:false });
  remoteUi.document.getElementById("view").innerHTML = remoteUi.context.lineHTML(remoteUi.proj, remoteUi.S.route);
  remoteUi.context.paintLineLifecycle(remoteUi.proj, remoteLine);
  const remoteBox = remoteUi.document.querySelector("#lt-task-ask-1 .lt-page-strip .lt-page-box");
  assert.ok(remoteBox, "remote client still shows the compact fallback card");
  assert.equal(remoteBox.querySelector(".fl-page-preview"), null, "remote client does not request local-only preview URL");
  assert.equal(remoteBox.querySelector(".lt-page-thumb").dataset.act, "open-output");
  assert.match(remoteBox.textContent, /Preview available on the host computer/);

  // Real HTTP route test: GET /api/lines/projects/:id/topics/:slug/preview-output
  const root = makeTmpDir("line-code-preview-http-");
  let server = null;
  let apiHandler = null;
  try {
    const stateDir = path.join(root, "state");
    const docsPath = path.join(root, "docs");
    const codePath = path.join(root, "code");
    fs.mkdirSync(stateDir, { recursive:true });
    fs.mkdirSync(docsPath, { recursive:true });
    fs.mkdirSync(path.join(codePath, "prototypes"), { recursive:true });
    const protoFile = path.join(codePath, "prototypes", "checkout.html");
    const unlistedFile = path.join(codePath, "prototypes", "secret.html");
    fs.writeFileSync(protoFile, "<!doctype html><html><head><title>Checkout Prototype</title></head><body><h1>Checkout</h1></body></html>");
    fs.writeFileSync(unlistedFile, "<!doctype html><html><body>Secret</body></html>");

    let local = true;
    const agents = { available:() => [{ id:"claude", available:true }], get:id => ({ id, available:true }) };
    apiHandler = createProjectLines({
      directory:stateDir,
      agents,
      serviceOptions:{ autoWatch:false },
      isThisComputer:() => local,
      authorizeRead:() => null,
      authorizeWrite:() => null,
      readJson:async req => { let s = ""; for await (const c of req) s += c; return JSON.parse(s || "{}"); },
      send:(res, status, data) => { res.writeHead(status, { "content-type":"application/json" }); res.end(JSON.stringify(data)); return true; },
    });
    const project = apiHandler.service.store.create({ name:"Demo", docsPath, codePath });
    const created = await apiHandler.service.createTopic(project, {
      text:"Build checkout prototype",
      title:"Checkout prototype",
      kinds:["ask", "work"],
      agent:"claude",
      start:false,
    });
    const realProto = fs.realpathSync(protoFile);
    apiHandler.service.store.writeText(project, `works/${created.slug}/work-1.md`, [
      "---",
      `line: ${created.slug}`,
      "step: work-1",
      "who: @claude",
      "---",
      "",
      "## Result",
      `Built [Checkout Prototype](${realProto}).`,
      "",
    ].join("\n"));
    const rawLine = apiHandler.service.store.readText(project, `lines/${created.slug}.md`).text.replace("[ ]", "[x]");
    apiHandler.service.store.writeText(project, `lines/${created.slug}.md`, rawLine);

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const handled = await apiHandler.handle(req, res, url);
      if (!handled && !res.writableEnded) { res.writeHead(404); res.end("Not found"); }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}/api/lines/projects/${encodeURIComponent(project.id)}/topics/${encodeURIComponent(created.slug)}/preview-output`;

    // Local request succeeds with sandboxed CSP.
    const r1 = await fetch(`${base}?step=work-1&path=${encodeURIComponent(realProto)}`);
    assert.equal(r1.status, 200);
    assert.match(r1.headers.get("content-type") || "", /text\/html/i);
    assert.match(r1.headers.get("content-security-policy") || "", /sandbox allow-scripts; default-src 'none'/);
    assert.match(await r1.text(), /<h1>Checkout<\/h1>/);

    // Unlisted code file is refused (404).
    const r2 = await fetch(`${base}?step=work-1&path=${encodeURIComponent(fs.realpathSync(unlistedFile))}`);
    assert.equal(r2.status, 404);

    // Remote request is refused (403 LOCAL_ONLY).
    local = false;
    const r3 = await fetch(`${base}?step=work-1&path=${encodeURIComponent(realProto)}`);
    assert.equal(r3.status, 403);
    const body3 = await r3.json();
    assert.equal(body3.code, "LOCAL_ONLY");
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try { apiHandler?.service?.close?.(); } catch {}
    fs.rmSync(root, { recursive:true, force:true });
  }
});

test("Next-step card comes only from the agent's own next steps", () => {
  const slug = "say-hi";
  const work = extra => ({ id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 07:49", out:"Hi there!", files:[], pictures:[], ...extra });
  const render = station => {
    const line = { id:slug, slug, title:"Say hi", status:"done", topicPath:`lines/${slug}.md`, stations:[{ id:"ask-1", index:0, kind:"ask", text:"Say hi", when:"2026-12-09 07:49", files:[], pictures:[] }, station] };
    const lifecycle = { playbook:{ id:"feature", name:"Feature", stages:[{ id:"idea", name:"Idea" }, { id:"plan", name:"Plan" }] }, nextSteps:PLAYBOOK_NEXT_STEPS.feature };
    const ui = loadLineUi({ line, files:[], lifecycle });
    ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
    vm.runInContext(`LINE_LIFE.cache.set(lineLifecycleKey(project(), project().lines[0]), { data:${JSON.stringify(lifecycle)}, rev:"r1", at:Date.now(), pending:false });`, ui.context);
    ui.context.paintLineLifecycle(ui.proj, line);
    return { ui, line, card:ui.document.querySelector("#lpNext") };
  };
  assert.equal(render(work({ reviewed:true })).card, null, "an accepted Work with no next steps gets no playbook guess");
  const steps = [{ label:"Say it in French", ask:"Say hi again in French" }];
  assert.equal(render(work({ state:"active", next:steps })).card, null, "nothing while the Work runs");
  const shown = render(work({ next:steps }));
  assert.ok(shown.card, "an unaccepted finished Work shows its next steps");
  assert.equal(shown.card.querySelector("[data-act='lt-next-go']").dataset.ask, "Say hi again in French");
  shown.ui.ACT["lt-next-off"](shown.card.querySelector("[data-act='lt-next-off']"));
  assert.equal(shown.ui.document.querySelector("#lpNext"), null, "Not now hides them");
});

test("takeMeta reads up to three next steps and the Work keeps them", () => {
  const F = require("../../modules/projects/format.js");
  const meta = F.takeMeta('Done.\n\n<!-- penecho: next="Dig deeper | Find two more sources" next="none" -->\n<!-- penecho: next=“Build it | Build the plan” -->');
  assert.equal(meta.text, "Done.");
  assert.deepEqual(meta.next, [{ label:"Dig deeper", ask:"Find two more sources" }, { label:"Build it", ask:"Build the plan" }]);
  assert.equal(F.takeMeta("No tag.").next, undefined);
});

test("a Work's next steps are saved when it ends and reach the page; a stopped Work has none", async () => {
  const ctx = makeTempProject();
  try {
    const { project, service, store } = ctx;
    const { slug } = await service.createTopic(project, { text:"Say hi", title:"Say hi", kinds:["ask", "work"], agent:"claude", start:false });
    const workOf = () => service.lineFrom(project, store.scan(project).topics.find(t => t.slug === slug)).stations.find(s => s.id === "work-1");
    await service.closeDetail(project, slug, "work-1", { result:'Hi there!\n\n<!-- penecho: next="Say it in French | Say hi again in French" -->', who:"claude" });
    assert.deepEqual(workOf().next, [{ label:"Say it in French", ask:"Say hi again in French" }]);
    assert.doesNotMatch(store.readText(project, `works/${slug}/work-1.md`).text, /penecho:/, "the tag never shows in the result");
    await service.closeDetail(project, slug, "work-1", { stopped:"Stopped by you", why:"stopped" });
    assert.equal(workOf().next, undefined);
  } finally { ctx.cleanup?.(); }
});

test("Sub-Line parent bar aligns to the 760px conversation column, and a request is shown whole in the words you wrote", () => {
  const slug = "arch-discuss";
  const longPrompt = [
    "Read-only architectural & implementation discussion (do NOT edit any files). Codebase: /Users/demo/workspace/penecho_071_version (branch 1.5.2, uncommitted Work 9 local SQLite helper matcher). Spec doc: /Users/demo/Documents/PenEcho/PenEcho/docs/local-helper-matching.md.",
    "",
    "User goal: Maximize the usage of our new local matching engine across PenEcho to give users noticeably more accurate helpers and workflows.",
    "",
    "Inspect the relevant source files and return concrete recommendations on priority, routing spine, helper accuracy, and verification pitfalls.",
  ].join("\n");
  const runOnPrompt = "Investigate every edge case in the sync pipeline and document all locking invariants across multi-tab reloads without altering any existing storage format or dropping pending offline writes when the network drops mid-save";
  const semiPrompt = "Should Workflows replace the Autopilot: Keep both: Autopilot/Direct stays, Workflows is a separate button; Workflow market on penecho.ai (Cloud repo, approval in the admin panel): how far should I go?: Build it and deploy to penecho.ai once tests pass; Where should I build? The shared 1.5.2 folder has other Works' uncommitted edits and 482 test files deleted today.: Directly in the shared 1.5.2 folder";
  const veryLongRunOn = "Investigate every edge case in the sync pipeline and document all locking invariants across multi-tab reloads without altering any existing storage format or dropping pending offline writes when the network drops mid-save while also verifying crash recovery across background workers and preserving every in-flight draft across browser restarts without losing any characters at the end";
  const line = {
    id:slug,
    slug,
    title:"Architecture Discussion: Maximize Local Matching Across Helpers & Workflows",
    status:"done",
    orchestratedBy:"PE-1792",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:longPrompt, when:"2026-12-09 07:53", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 07:58", out:"Decision: build one classification spine.", files:[], pictures:[] },
      { id:"ask-2", index:2, kind:"ask", text:runOnPrompt, when:"2026-12-09 08:10", files:[], pictures:[] },
      { id:"work-2", index:3, kind:"work", label:"Work 2", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 08:15", out:"Documented all locking invariants.", files:[], pictures:[] },
      { id:"ask-3", index:4, kind:"ask", text:semiPrompt, when:"2026-12-09 13:54", files:[], pictures:[] },
      { id:"work-3", index:5, kind:"work", label:"Work 3", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 13:58", out:"Built workflows.", files:[], pictures:[] },
      { id:"ask-4", index:6, kind:"ask", text:veryLongRunOn, when:"2026-12-09 14:00", files:[], pictures:[] },
      { id:"work-4", index:7, kind:"work", label:"Work 4", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 14:05", out:"Verified.", files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line, files:[] });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  // 1. Sub-Line parent bar renders in #lpHead, CSS aligns it to the 760px conversation column, and browser-pane keeps negative margins off tasks view.
  assert.ok(ui.document.querySelector("#lpHead #lpParentBar"), "Sub-Line parent bar renders inside #lpHead");
  const cssText = require("../helpers/source.js").source("apps/web/lines/line.css");
  const bpCssText = require("../helpers/source.js").source("apps/web/lines/browser-pane.css");
  assert.match(cssText, /\.lp\.is-tasks-view\s+\.lp-parent-bar\s*\{[^}]*order:\s*-1[^}]*max-width:\s*760px[^}]*margin:\s*10px auto 0/, "tasks-view Sub-Line bar sits as a centered 760px eyebrow");
  assert.match(bpCssText, /\.lp\.has-browser:not\(\.is-tasks-view\)\s+\.lp-parent-bar\b/, "browser-pane negative margins do not clobber tasks-view Sub-Line alignment");

  // 2. All turns stay visible in chronological order (no hidden history folder), and 4+ asks enable the right-edge jump map.
  const latest = ui.document.querySelector("#lt-task-ask-4");
  assert.equal(latest.querySelector(".ln-ask.is-late").textContent, veryLongRunOn);
  assert.equal(latest.querySelector(".lt-row-head"), null, "the latest request is not a button");
  assert.equal(ui.document.querySelector("#lpTasks [data-act='lt-history']"), null, "no earlier-requests hidden folder in conversation layout");
  const visibleIds = () => [...ui.document.querySelectorAll("#lpTasks .lt-row")].map(row => row.id);
  assert.deepEqual(visibleIds(), ["lt-task-ask-1", "lt-task-ask-2", "lt-task-ask-3", "lt-task-ask-4"]);
  for (const [id, text] of [["ask-1", longPrompt], ["ask-2", runOnPrompt], ["ask-3", semiPrompt]]) {
    assert.equal(ui.document.querySelector(`#lt-task-${id} .ln-ask`).textContent, text, "nothing is cut, repeated or lost");
  }
  const mapBtns = [...ui.document.querySelectorAll("#lpMap button[data-act='lt-jump-ask']")];
  assert.equal(mapBtns.length, 4, "4+ tasks populate the right-edge jump map");
  assert.equal(ui.document.querySelector("#lpMap").hidden, false);

  const long = { ...line, id:"long", slug:"long", stations:[{ ...line.stations[0], text:`${longPrompt}\n1. First\n2. Second\n${"x\n".repeat(12)}` }] };
  const longUi = loadLineUi({ line:long });
  longUi.document.getElementById("view").innerHTML = longUi.context.lineHTML(longUi.proj, longUi.S.route);
  longUi.context.paintLineLifecycle(longUi.proj, long);
  const toggle = () => longUi.document.querySelector(".lt-ask-toggle[data-act='lt-ask-toggle']");
  assert.ok(!toggle().hidden);
  assert.equal(toggle().getAttribute("aria-label"), "Show all", "the arrow opens it, and says so to a screen reader");
  assert.equal(toggle().getAttribute("aria-expanded"), "false");
  assert.deepEqual([...longUi.document.querySelectorAll(".ln-num")].map(el => el.textContent), ["1.First", "2.Second"], "numbered lines keep their edge");
  longUi.ACT["lt-ask-toggle"](toggle());
  assert.ok(longUi.document.querySelector(".ln-ask.is-all"));
  assert.equal(toggle().getAttribute("aria-label"), "Show less");
  assert.equal(toggle().getAttribute("aria-expanded"), "true");
});

test("typing in an inline task question textbox keeps focus across paintLineLifecycle refreshes, updates sibling tasks, and clears when the question changes", () => {
  const slug = "restore-tests";
  const line = {
    id:slug,
    slug,
    title:"Restore deleted tests",
    status:"wait",
    questionRev:"rev-1",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Check the deleted test files", when:"2026-12-09 08:20", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"wait", reviewed:true,
        when:"2026-12-09 08:21", out:"Waiting for your answer.",
        questionRev:"rev-1",
        questions:[{ id:"q1", text:"Restore the 499 deleted test files before implementing?", options:["Yes, restore them first", "No, they were removed on purpose"] }],
        files:[], pictures:[],
      },
      { id:"ask-2", index:2, kind:"ask", text:"Run smoke check", when:"2026-12-09 08:25", files:[], pictures:[] },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", agent:"antigravity", state:"active", now:"Checking files…",
        when:"2026-12-09 08:26", out:"", files:[], pictures:[],
      },
    ],
  };
  const ui = loadLineUi({ line });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const task1 = ui.document.querySelector("#lt-task-ask-1");
  const wboxBefore = task1.querySelector(".lt-wbox");
  const choice2 = task1.querySelectorAll(".q-choice")[1];
  assert.ok(choice2, "inline question choice renders inside #lpTasks");
  ui.ACT["pick-q-opt"](choice2);

  const input = task1.querySelector(".q-input");
  assert.ok(input, "inline question textbox renders inside #lpTasks");
  input.focus();
  Object.defineProperty(ui.document, "activeElement", { value:input, configurable:true });
  input.value = "only st";
  ui.context.rememberQuestionDraft({ target:input });

  // 1. Poll/refresh after typing changes S.qDrafts -> must NOT replace the focused input or sibling .lt-wbox.
  ui.context.paintLineLifecycle(ui.proj, line);
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .q-input"), input, "focused .q-input node is preserved across refresh");
  assert.equal(ui.document.activeElement, input, "focus stays on the .q-input node");
  assert.equal(input.value, "only st", "typed text is preserved");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-wbox"), wboxBefore, "unchanged sibling .lt-wbox is not recreated");

  // 2. While still typing in Task 1, Task 2 updates -> Task 2 updates in place while Task 1's input stays untouched & focused.
  line.stations[3].state = "done";
  line.stations[3].out = "Smoke check finished.";
  ui.context.paintLineLifecycle(ui.proj, line);
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .q-input"), input, "focused .q-input stays intact when a sibling task updates");
  assert.equal(ui.document.activeElement, input, "focus remains on .q-input when a sibling task updates");
  assert.match(ui.document.querySelector("#lt-task-ask-2").textContent, /Smoke check finished\./, "sibling task card updates live");

  // 3. When the question revision changes or is answered, the stale card IS replaced immediately even if focused.
  line.stations[1].questions = [];
  line.stations[1].questionRev = "rev-2";
  line.stations[1].state = "done";
  ui.context.paintLineLifecycle(ui.proj, line);
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .q-card"), null, "answered question card is removed on refresh");

  // 4. Live tool prompt (.q-card[data-req-card]) inside #lpTasks also preserves focus while req & launch match, and updates when launch changes.
  line.stations[1].state = "wait";
  line.stations[1].asking = {
    kind:"tool", answerable:true, id:"req-1", launchId:"launch-1", step:"work-1", agent:"claude",
    questions:[{ id:"t1", text:"Pick a target?", options:["Alpha", "Beta"] }],
  };
  ui.context.paintLineLifecycle(ui.proj, line);
  const toolInput = ui.document.querySelector("#lt-task-ask-1 .q-input[data-q-kind='tool']");
  assert.ok(toolInput, "tool prompt input renders inside #lpTasks");
  Object.defineProperty(ui.document, "activeElement", { value:toolInput, configurable:true });
  toolInput.value = "custom steer";
  ui.context.rememberQuestionDraft({ target:toolInput });
  ui.context.paintLineLifecycle(ui.proj, line);
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .q-input[data-q-kind='tool']"), toolInput, "focused tool prompt input is preserved across refresh");
  assert.equal(ui.document.activeElement, toolInput, "focus stays on tool prompt input");

  line.stations[1].asking = { ...line.stations[1].asking, launchId:"launch-2" };
  ui.context.paintLineLifecycle(ui.proj, line);
  assert.notEqual(ui.document.querySelector("#lt-task-ask-1 .q-input[data-q-kind='tool']"), toolInput, "new tool launch replaces the old prompt card");
});

test("Mark reviewed is the last quiet word of the page, even when the same Work has an Accept", () => {
  const slug = "mark-reviewed-last";
  const line = {
    id:slug,
    slug,
    title:"Mark reviewed order",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-0", index:0, kind:"ask", text:"Think about phase 1", when:"2026-12-09 08:00", files:[], pictures:[] },
      { id:"work-0", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 08:05", out:"Thought about it.", files:[], pictures:[] },
      { id:"ask-1", index:2, kind:"ask", text:"Plan phase 1", when:"2026-12-09 09:00", files:[], pictures:[] },
      {
        id:"work-1", index:3, kind:"work", label:"Work 2", agent:"claude", state:"done", reviewed:false,
        when:"2026-12-09 09:05", out:"Implementation plan ready.", files:[], pictures:[],
        next:[{ label:"Build Phase 1", ask:"Build Phase 1 now" }],
      },
    ],
  };
  const lifecycle = { playbook:{ id:"feature", name:"Feature", stages:[{ id:"plan", name:"Plan" }, { id:"build", name:"Build" }] }, nextSteps:PLAYBOOK_NEXT_STEPS.feature };
  const ui = loadLineUi({ line, files:[], lifecycle });
  ui.context.lineWorking = () => false;
  ui.context.canMarkReviewed = l => ui.context.LINE_STATUS.canMarkReviewed(l);
  ui.context.canReview = s => Boolean(s && s.kind === "work" && s.state === "done");
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  vm.runInContext(`LINE_LIFE.cache.set(lineLifecycleKey(project(), project().lines[0]), { data:${JSON.stringify(lifecycle)}, rev:"r1", at:Date.now(), pending:false });`, ui.context);
  ui.context.paintLineLifecycle(ui.proj, line);

  const feed = ui.document.querySelector("#lpTasks");
  const children = [...feed.children];
  const groupsIdx = children.findIndex(el => el.classList.contains("lt-groups"));
  const nextIdx = children.findIndex(el => el.id === "lpNext");
  const reviewIdx = children.findIndex(el => el.classList.contains("lt-rall"));
  assert.ok(groupsIdx >= 0, "task groups render inside #lpTasks");
  assert.ok(nextIdx > groupsIdx, "Next step renders after task groups");
  assert.ok(reviewIdx > nextIdx, "Mark reviewed renders after Next step");
  assert.equal(reviewIdx, children.length - 1, "Mark reviewed is the last row of #lpTasks");
  assert.ok(children[reviewIdx].classList.contains("lt-signoff"), "renders Design 2 Editorial Sign-Off Rule");
  assert.match(children[reviewIdx].textContent, /Mark all reviewed/);
  assert.equal(ui.document.querySelector("#lpTasks [data-act='lt-accept']"), null, "Design 2 omits the Accept button on results");
  line.stations[1].reviewed = true;
  ui.context.paintLineLifecycle(ui.proj, line);
  const tail = ui.document.querySelector("#lpTasks .lt-rall");
  assert.ok(tail, "Mark reviewed stays prominent at the end when one Work remains unreviewed");
  assert.match(tail.textContent, /Mark reviewed/);
  assert.equal([...ui.document.querySelector("#lpTasks").children].at(-1), tail, "Mark reviewed is the last row of #lpTasks");
  line.stations[3].reviewed = true;
  ui.context.paintLineLifecycle(ui.proj, line);
  const doneTail = ui.document.querySelector("#lpTasks .lt-signoff.is-done");
  assert.ok(doneTail && doneTail.querySelector("[data-act='lt-unreview-line']"), "all-reviewed Line shows Signed-Off confirmation with Undo");
});

test("an unmerged branch Task ends with the same sign-off bar as a finished one, not the old To review row", () => {
  const slug = "ready-branch-signoff";
  const line = {
    id:slug, slug, title:"Unmerged branch", status:"ready", branch:"feature/signoff", topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-0", index:0, kind:"ask", text:"Build it", when:"2026-12-11 16:00", files:[], pictures:[] },
      { id:"work-0", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:false, when:"2026-12-11 16:20", out:"Built.", files:[], pictures:[] },
      { id:"ask-1", index:2, kind:"ask", text:"Polish it", when:"2026-12-11 16:30", files:[], pictures:[] },
      { id:"work-1", index:3, kind:"work", label:"Work 2", agent:"claude", state:"done", reviewed:false, when:"2026-12-11 16:35", out:"Polished.", files:[], pictures:[] },
      { id:"finished", index:4, kind:"merge", label:"Finished", state:"wait", toReview:true, when:"2026-12-11 16:35", finished:true, files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line, files:[] });
  ui.context.lineWorking = () => false;
  ui.context.canMarkReviewed = l => ui.context.LINE_STATUS.canMarkReviewed(l);
  ui.context.canReview = s => Boolean(s && s.kind === "work" && s.state === "done");
  ui.context.canMerge = () => false;
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const feed = ui.document.querySelector("#lpTasks");
  assert.equal(feed.querySelector(".lt-end-wrap"), null, "the old inline To review row is gone");
  const signoff = feed.querySelector(".lt-signoff.lt-rall");
  assert.ok(signoff && !signoff.classList.contains("is-done"), "the sign-off bar renders for a ready Task");
  assert.match(signoff.textContent, /Ready for your sign-off/);
  assert.match(signoff.textContent, /Mark all reviewed/);
  assert.equal([...feed.children].at(-1), signoff, "the sign-off bar is the last row");
});

test("Line tasks show all turns in conversation order, keep Worked steps collapsed until expanded, and show distinct outputs", () => {
  const slug = "ipad-plan-rows";
  const canvasPage = `files/${slug}/ipad-canvas-simple.html`;
  const otherPages = `files/${slug}/ipad-other-pages-simple.html`;
  const shotPng = `files/${slug}/ipad-capture.png`;
  const t0 = Date.UTC(2026, 11, 7, 5, 0, 0);
  const line = {
    id:slug,
    slug,
    title:"iPad app plan",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"how to capture ipad screen from this mac?", when:"2026-12-07 03:53", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:true,
        startedAt:t0 - 3600_000, when:"2026-12-07 03:54",
        out:"You can capture the iPad screen while plugged in by USB.",
        outputs:[{ kind:"picture", path:shotPng, title:"First screenshot from your iPad" }],
        files:[], pictures:[],
      },
      {
        id:"ask-2", index:2, kind:"ask",
        text:"1. fix this page(pic1). do not make any hint in center, just let user draw\n2. top right is mess, give me design, no codes now\nMake design first for those pages.",
        when:"2026-12-07 04:53", files:[], pictures:[],
      },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", agent:"claude", state:"done", reviewed:true,
        startedAt:t0, when:"2026-12-07 05:23",
        out:"Waiting for the design Sub-Line to finish.",
        outputs:[{ kind:"page", path:canvasPage, title:"Simple Canvas" }],
        files:[], pictures:[],
      },
      {
        id:"work-3", index:4, kind:"work", label:"Work 3", agent:"claude", state:"done", reviewed:true,
        startedAt:t0 + 240_000, when:"2026-12-07 05:27",
        challenge:{ role:"brief", work:"work-2", names:["UI pad/phone design"], verdict:"2 to fix" },
        out:"Two layout problems would hurt touch use.",
        files:[], pictures:[],
      },
      {
        id:"work-4", index:5, kind:"work", label:"Work 4", agent:"claude", state:"done", reviewed:true,
        startedAt:t0 + 420_000, when:"2026-12-07 05:33",
        challenge:{ role:"feedback", work:"work-2", names:["UI pad/phone design"] },
        out:"Both problems the review found are fixed in the design prototype, and I've re-checked them in a browser.",
        outputs:[{ kind:"page", path:canvasPage, title:"Simple Canvas" }],
        files:[], pictures:[],
      },
      { id:"ask-3", index:6, kind:"ask", text:"OK, what other pages?", when:"2026-12-07 05:35", files:[], pictures:[] },
      {
        id:"work-5", index:7, kind:"work", label:"Work 5", agent:"antigravity", state:"done", reviewed:false,
        startedAt:t0 + 600_000, when:"2026-12-07 05:48",
        out:"Designed all the other iPad and phone pages in one clickable prototype.",
        outputs:[
          { kind:"page", path:otherPages, title:"Simple Pages" },
          { kind:"page", path:canvasPage, title:"Simple Canvas" },
        ],
        files:[], pictures:[],
      },
    ],
  };
  const files = [
    { path:shotPng, title:"First screenshot from your iPad", kind:"picture", mtime:t0 - 3500_000 },
    { path:canvasPage, title:"Simple Canvas", kind:"page", mtime:t0 + 430_000 },
    { path:otherPages, title:"Simple Pages", kind:"page", mtime:t0 + 700_000 },
  ];
  const ui = loadLineUi({ line, files });
  ui.context.STATE_TEXT = { done:"Done", ready:"Done" };
  ui.context.workRunning = () => false;
  ui.context.isTodo = () => false;
  ui.context.lineReviewed = () => true;
  ui.context.lineNeedsYou = () => false;
  ui.context.subLinesOf = () => [
    { id:"sub-1", code:"PE-1701", title:"iPad plan · Neon view", status:"done", stations:[] },
    { id:"sub-2", code:"PE-1702", title:"iPad plan · Carbon view", status:"done", stations:[] },
  ];
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const rows = () => [...ui.document.querySelectorAll("#lpTasks .lt-row")];
  assert.equal(ui.document.querySelector("#lpSteps"), null);
  assert.equal(ui.ACT["life-step-filter"], undefined);
  assert.ok(rows().every(row => row.classList.contains("is-open")), "all turns render open in conversation order");
  assert.equal(ui.document.querySelector("#lpTasks [data-act='lt-history']"), null);
  const toggles = () => rows().map(row => row.querySelector(".lt-wk")).filter(Boolean);
  assert.equal(toggles().length, 1, "only multi-run/Sub-Line turns show a Steps disclosure; single-run direct turns link straight to Work details");
  assert.equal(toggles()[0].getAttribute("aria-expanded"), "false", "earlier multi-run disclosure starts collapsed");
  assert.ok(rows().every(row => row.querySelector(".lt-jhead.is-direct button.lt-jhead-l.lt-jhead-hit[data-act='line-work']")), "every direct turn leads with clickable attribution header");
  assert.ok(rows().every(row => !row.querySelector(".lt-jhead.is-direct .lt-time-link")), "redundant right-side detail link is removed on every direct turn");

  // Earlier turn still shows Work 4's finished answer directly, with Details reachable via the answer button.
  const row2 = ui.document.querySelector("#lt-task-ask-2");
  assert.equal(row2.querySelector(".lt-row-kind"), null);
  assert.match(row2.querySelector(".lt-res .ln-lead")?.textContent || "", /^Both problems the review found are fixed/);
  assert.ok(row2.querySelector('[data-act="line-work"]'), "Details stays directly available");

  // 3. Later task (ask-3) only shows its own new page, not the unmodified Simple Canvas from ask-2.
  const m = ui.context.lineStepsModel(ui.proj, line);
  const task3 = m.tasks.find(tk => tk.id === "ask-3");
  assert.deepEqual(Array.from(task3.outputs, o => o.path), [otherPages]);

  ui.ACT["lt-expand-all"](ui.document.querySelector(".lt-row"));
  assert.deepEqual(toggles().map(t => t.getAttribute("aria-expanded")), ["true"], "Expand all opens every Steps disclosure");
  const collapse = ui.document.createElement("button");
  collapse.dataset.expand = "0";
  ui.ACT["lt-expand-all"](collapse);
  assert.deepEqual(toggles().map(t => t.getAttribute("aria-expanded")), ["false"], "Collapse all closes every Steps disclosure");
});

test("opening a Line scrolls only as far as needed when its latest three requests fit above the composer", () => {
  const { document, context } = loadLineUi({ line:{ id:"recent", stations:[] } });
  document.querySelector("#view").innerHTML = '<div id="lpScroll"><div id="lpTasks"><div class="lt-groups"><div class="lt-row"></div><div class="lt-row"></div><div class="lt-row"></div></div></div><div class="lp-dock"></div></div>';
  const box = document.querySelector("#lpScroll"), rows = document.querySelectorAll(".lt-row");
  const rect = (top, height) => ({ top, height, bottom:top + height });
  box.getBoundingClientRect = () => rect(140, 700);
  Object.defineProperty(box.querySelector(".lp-dock"), "offsetHeight", { value:160 });
  box.scrollTop = 0;
  let scroll;
  box.scrollTo = options => { scroll = options.top; };
  rows[0].getBoundingClientRect = () => rect(195, 160);
  rows[2].getBoundingClientRect = () => rect(480, 320);
  context.scrollToLatestTask({ opening:true });
  assert.equal(scroll, undefined, "all three request headers and the start of the latest result already fit");
  rows[2].getBoundingClientRect = () => rect(540, 320);
  context.scrollToLatestTask({ opening:true });
  assert.equal(scroll, 26, "reveal the latest result while keeping the first recent header visible");
});

// Tables are sized from their content: each column gets a readable floor (its widest cell, capped),
// short cells never wrap, and long paths break at their own separators instead of crushing columns.
function tableUi() {
  const ui = loadLineUi({ line:{ id:"tables", stations:[] } });
  const markdown = require("../helpers/source.js").source("apps/web/lines/markdown.js");
  vm.runInContext(markdown, ui.context, { filename:"markdown.js" });
  return ui;
}
const floorOf = th => {
  const m = /--md-floor:\s*([\d.]+)em/.exec(th.getAttribute("style") || "");
  return m ? Number(m[1]) : 0;
};
const renderBoth = (context, proj, source) => [context.renderMd(source, proj), context.sayHTML(source)];

test("Chinese tables keep 2-5 character labels on one line instead of one character per line (image-204)", () => {
  const { context, document, proj } = tableUi();
  const notes = "| 编号 | 你的批注 | AI 需要完成的事情 |\n|---|---|---|\n| C1 | 按钮太大 | 缩小按钮 |\n| C2 | 靠近一点 | 减少两个区域之间的间距 |\n| C3 | 删除这里 | 删除指定模块 |\n| C4 | 标题更突出 | 调整标题视觉层级 |";
  const results = "| 修改内容 | 结果 |\n|---|---|\n| 按钮缩小 | ✅ 已完成 |\n| 间距调整 | ✅ 已完成 |\n| 删除模块 | ✅ 已完成 |\n| 标题突出 | ⚠️ 需要进一步确认 |";
  for (const html of renderBoth(context, proj, `${notes}\n\n${results}`)) {
    document.querySelector("#view").innerHTML = html;
    const [one, two] = document.querySelectorAll("#view table");
    assert.equal(document.querySelectorAll("#view .md-cell-compact").length, 0, "no column is squeezed to its narrowest possible width");
    const [id, note, todo] = one.querySelectorAll("th");
    assert.ok(floorOf(id) >= 1.5, "编号 column keeps two characters side by side");
    assert.ok(floorOf(note) >= 5, "你的批注 column fits 标题更突出 on one line");
    assert.ok(floorOf(todo) >= 9 && floorOf(todo) <= 10, "the task column fits most of its phrases and stays capped");
    for (const cell of [id, note, ...one.querySelectorAll("td:nth-child(1), td:nth-child(2)")]) assert.ok(cell.classList.contains("md-nw"), `${cell.textContent} stays on one line`);
    const [change, result] = two.querySelectorAll("th");
    assert.ok(floorOf(change) >= 4, "修改内容 fits on one line");
    assert.ok(floorOf(result) >= 8, "⚠️ 需要进一步确认 fits on one line");
  }
});

test("English comparison tables keep a roomy row-label column and whole words (image-186)", () => {
  const { context, document, proj } = tableUi();
  const comparison = "| | Inline Ledger | Impact Scorecard | Quality Receipt |\n|---|---|---|---|\n| **First glance** | Each step owns its own findings and closure in place | Executive scorecard at top | Calm thread + single summary receipt bar above result |\n| **What a step found** | Severity + category pills | Categorized tiles | One-line summary on receipt |\n| **How PenEcho helped** | Quiet proof strip directly under workflow header | Integrated along the bottom bar | Itemized dotted-leader receipt |";
  const wide = "| # | P0 | Result | Evidence | Required fix | Status |\n|---|---|---|---|---|---|\n| 1 | P0 | A readable result | Browser proof | Done | Ready |";
  for (const html of renderBoth(context, proj, `${comparison}\n\n${wide}`)) {
    document.querySelector("#view").innerHTML = html;
    const [four, six] = document.querySelectorAll("#view table");
    assert.equal(four.querySelectorAll("th").length, 4);
    assert.equal(four.querySelector("td").textContent, "First glance");
    assert.ok(floorOf(four.querySelector("th")) >= 9, "the empty-headed label column fits How PenEcho helped");
    for (const th of four.querySelectorAll("th:not(:first-child)")) assert.equal(floorOf(th), 10, "prose columns get the full readable floor");
    const heads = six.querySelectorAll("th");
    assert.equal(heads.length, 6);
    assert.ok(floorOf(heads[0]) > 0 && floorOf(heads[0]) < 1.5, "# stays tight");
    assert.ok(floorOf(heads[1]) < 2, "P0 stays tight");
    assert.ok(six.querySelector("td").classList.contains("md-nw"));
  }
});

test("tables normalise jagged rows, keep alignments, and need a real separator row", () => {
  const { context, document, proj } = tableUi();
  const source = "| Left | Mid | Right |\n|:---|:---:|---:|\n| a | b |\n| 1 | 2 | 3 | 4 |\n| `x|y` | \\| | z |";
  for (const html of renderBoth(context, proj, source)) {
    document.querySelector("#view").innerHTML = html;
    const rows = [...document.querySelectorAll("#view tbody tr")];
    assert.deepEqual(rows.map(r => r.querySelectorAll("td").length), [3, 3, 3], "every row has the header's cell count");
    assert.equal(rows[0].querySelectorAll("td")[2].textContent, "");
    assert.equal(rows[2].querySelector("td code").textContent, "x|y", "a pipe inside inline code stays in its cell");
    assert.equal(rows[2].querySelectorAll("td")[1].textContent, "|");
    const heads = document.querySelectorAll("#view th");
    assert.doesNotMatch(heads[0].getAttribute("style") || "", /text-align/);
    assert.match(heads[1].getAttribute("style") || "", /text-align:\s*center/);
    assert.match(rows[0].querySelectorAll("td")[2].getAttribute("style") || "", /text-align:\s*right/);
  }
  document.querySelector("#view").innerHTML = context.renderMd("| a | b |\n| | |\n| c | d |", proj);
  assert.equal(document.querySelectorAll("#view table").length, 0, "a row of empty cells is not a separator");
});

test("long paths and links in table cells get break points without changing their text", () => {
  const { context, document, proj } = tableUi();
  const file = "modules/projects/agent-help.js";
  const source = `| File | Why |\n|---|---|\n| \`${file}\` | Writes the help text for every agent run |`;
  for (const html of renderBoth(context, proj, source)) {
    document.querySelector("#view").innerHTML = html;
    const code = document.querySelector("#view td code");
    assert.equal(code.textContent, file);
    assert.ok(code.querySelectorAll("wbr").length >= 3, "the path may wrap after its slashes");
    assert.equal(floorOf(document.querySelector("#view th")), 10, "the path column keeps a readable floor");
  }
});

test("Task results render each table inside a single scrolling wrapper", () => {
  const { context, proj } = tableUi();
  const html = context.lnRenderFullMarkdown(proj, proj.lines[0], { tasks:[] }, "Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n", "", []);
  assert.match(html, /class="md-table"/);
  assert.doesNotMatch(html, /lt-tw/, "no second overflow wrapper around the table");
});

test("entering a Line with no kept place shows its bottom at once, without an animated scroll", () => {
  const { document, context } = loadLineUi({ line:{ id:"bottom", stations:[] } });
  document.querySelector("#view").innerHTML = '<div id="lpScroll"><div id="lpTasks"></div><div id="lpThread"></div></div>';
  const box = document.querySelector("#lpScroll");
  Object.defineProperty(box, "scrollHeight", { value:2000, configurable:true });
  Object.defineProperty(box, "clientHeight", { value:800, configurable:true });
  box.scrollTop = 0;
  let animated = 0;
  box.scrollTo = () => { animated += 1; };
  assert.equal(typeof context.showLineBottom, "function", "the page can open at its bottom");
  context.showLineBottom(box);
  assert.equal(box.scrollTop, 1200, "the latest content is in view, not the top of the Line");
  assert.equal(animated, 0, "it is there at once, not scrolled to with an animation");
  context.stopLineBottom();
});

test("the opening bottom follows Chromium anchoring and viewport resizing until the user moves", () => {
  const { document, context } = loadLineUi({ line:{ id:"bottom", stations:[] } });
  document.querySelector("#view").innerHTML = '<div id="lpScroll"><div id="lpTasks"></div><div id="lpThread"></div></div>';
  const box = document.querySelector("#lpScroll");
  let height = 2000, viewport = 800, resize;
  Object.defineProperties(box, { scrollHeight:{ get:() => height }, clientHeight:{ get:() => viewport } });
  const observed = [];
  context.ResizeObserver = class {
    constructor(fn) { resize = fn; }
    observe(el) { observed.push(el.id); }
    disconnect() {}
  };
  context.showLineBottom(box);
  assert.deepEqual(observed, ["lpScroll", "lpTasks", "lpThread"]);
  height = 2400;
  box.scrollTop += 180; // Anchor adjustment arrives before ResizeObserver runs.
  box.dispatchEvent(new context.window.Event("scroll"));
  assert.equal(box.scrollTop, 1600);
  height = 2800;
  viewport = 750;
  resize();
  assert.equal(box.scrollTop, 2050);
  box.scrollTop = 300;
  box.dispatchEvent(new context.window.Event("scroll"));
  height = 3000;
  resize();
  assert.equal(box.scrollTop, 300);
  context.showLineBottom(box);
  box.dispatchEvent(new context.window.Event("touchstart"));
  height = 3200;
  resize();
  assert.equal(box.scrollTop, 2250);
});

test("mounting a Line with no kept place opens it at the bottom", () => {
  const line = {
    id:"bottom", slug:"bottom", title:"Bottom line", status:"done",
    stations:[{ id:"ask-1", index:0, kind:"ask", text:"One ask", when:"2026-12-10 10:00", files:[], pictures:[] }],
  };
  const ui = loadLineUi({ line });
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  let bottom = 0, latest = 0;
  ui.context.showLineBottom = () => { bottom += 1; };
  ui.context.scrollToLatestTask = () => { latest += 1; };
  ui.context.scrollToLatest = () => { latest += 1; };
  ui.context.mountLine(ui.proj, ui.S.route);
  assert.equal(bottom, 1, "a fresh Line opens at its bottom");
  assert.equal(latest, 0, "it does not stop at the latest request instead");
  ui.context.mountLine(ui.proj, { ...ui.S.route, step:"work-1" }, { reload:true });
  assert.equal(bottom, 2, "reloading with a Work hash also opens at the bottom");
  assert.equal(latest, 0);
});

test("PE-1872: a running Ask spins one circle only, the mark on the line", () => {
  const slug = "one-spinner";
  const line = {
    id:slug,
    slug,
    title:"One spinner",
    status:"working",
    running:true,
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Check the deleted test files", when:"2026-12-09 08:20", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:true, when:"2026-12-09 08:21", out:"Done.", files:[], pictures:[] },
      { id:"ask-2", index:2, kind:"ask", text:"Run smoke check", when:"2026-12-09 08:25", files:[], pictures:[] },
      { id:"work-2", index:3, kind:"work", label:"Work 2", agent:"antigravity", state:"active", now:"Checking files…", when:"2026-12-09 08:26", out:"", files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const card = ui.document.querySelector("#lt-task-ask-2");
  assert.ok(card?.classList.contains("is-open"), "the running Ask is open");
  assert.equal(card.querySelectorAll(".ln-gl.is-run").length, 1, "one status circle per running Ask");
  assert.equal(card.querySelector(".ln-say.is-live"), null);
  assert.equal(card.querySelector(".lt-pill, .lt-dot"), null, "no pill and no dot beside it");
  const css = require("../helpers/source.js").source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const spinning = [...css.matchAll(/(?<=^|\})\s*([^{}@]+)\{([^}]*)\}/g)]
    .filter(m => /animation:[^;}]*\b(?:spin|ln-turn)\b/.test(m[2]))
    .map(m => m[1].trim())
    .filter(sel => /(^|[\s,])\.(lt-|ln-|st-num|wf-)/.test(sel));
  assert.deepEqual(spinning, [".ln-gl.is-run::after"], "that ring is the one thing that turns on the line, around the agent's face");
});

test("the To review dot at the end of a Line keeps its fill inside the dot", () => {
  // .nd::before is position:absolute with an inset; a static .nd let it fill the whole end row as an orange band.
  const css = ["lines.css", "line.css"].map(f => require("../helpers/source.js").page(f)).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/(?<=^|\})\s*([^{}@]+)\{([^}]*)\}/g)].map(m => ({ sel:m[1].trim(), body:m[2] }));
  assert.ok(rules.some(r => r.sel === ".nd::before" && /position:\s*absolute/.test(r.body)), "the dot's fill is placed absolutely");
  const endDot = rules.filter(r => /\.lt-end-wrap\b[^,]*\.nd$/.test(r.sel) && /position:/.test(r.body));
  assert.ok(endDot.length, "the end row styles its dot");
  for (const r of endDot) assert.match(r.body, /position:\s*(?:relative|absolute)/, `${r.sel} must stay the box its fill is placed in`);
});

test("the line has no boxes: requests, steps and results carry no border, shadow or fill of their own", () => {
  const css = require("../helpers/source.js").source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const sel of [".ln-n", ".ln-bd", ".ln-row", ".ln-fold", ".ln-ask", ".ln-lead", ".lt-feed", ".lt-next"]) {
    const bodies = [...css.matchAll(new RegExp(`(?<=^|\\})\\s*${sel.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`, "g"))].map(m => m[1]);
    assert.ok(bodies.length, sel);
    for (const body of bodies) assert.doesNotMatch(body, /(?:^|[;\s])(?:border(?:-(?:left|top|right|bottom))?:(?!\s*0)|box-shadow:(?!\s*none)|background:(?!\s*none))/, `${sel} draws a box`);
  }
  assert.doesNotMatch(css, /\.lt-row-surface|\.lt-wbox|\.lt-arrow/, "the old cards are gone");
});

test("Line detail header is one line: the title, its branch, Stop and More", () => {
  const slug = "orch-header";
  const line = {
    id:slug,
    slug,
    title:"Workflows replace Auto Playbooks",
    status:"done",
    orchestratorRef:"PE-1792",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Plan the workflows", when:"2026-12-09 07:53", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:true, when:"2026-12-09 07:58", out:"Planned.", files:[], pictures:[] },
      { id:"ask-2", index:2, kind:"ask", text:"Build them", when:"2026-12-09 08:10", files:[], pictures:[] },
      { id:"work-2", index:3, kind:"work", label:"Work 2", agent:"claude", state:"done", reviewed:false, when:"2026-12-09 08:15", out:"Built.", files:[], pictures:[] },
      { id:"ask-3", index:4, kind:"ask", text:"Check the changes", when:"2026-12-09 09:00", files:[], pictures:[] },
      { id:"work-3", index:5, kind:"work", label:"Work 3", agent:"claude", state:"done", reviewed:true, when:"2026-12-09 09:05", out:"Checked.", files:[], pictures:[] },
    ],
  };
  const subs = [
    { id:"sub-1", code:"PE-1858", title:"Workflows B: app UI", status:"done", orchestratedBy:"PE-1792", stations:[] },
    { id:"sub-2", code:"PE-1859", title:"Workflows C: market", status:"done", orchestratedBy:"PE-1792", stations:[] },
  ];
  const ui = loadLineUi({ line, files:[] });
  ui.context.STATE_TEXT = { done:"Done", ready:"Done" };
  ui.context.workRunning = () => false;
  ui.context.isTodo = () => false;
  ui.context.lineReviewed = () => true;
  ui.context.lineNeedsYou = () => false;
  ui.context.lineWorking = () => false;
  ui.context.orchAnswers = () => false;
  ui.context.subLinesOf = () => subs;
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  // 1. One row, with no counts, badges, status pill or since.
  const head = ui.document.querySelector("#lpHead");
  assert.equal(head.querySelectorAll(".lp-head-row").length, 1);
  assert.equal(head.querySelector(".lp-head-sub, .lp-role-badge, .lt-pill, .lp-head-count, .lp-tools"), null);
  assert.equal(head.querySelector("#lpTitle").textContent, "Workflows replace Auto Playbooks");
  assert.doesNotMatch(head.textContent, /\btasks?\b|sub-Lines?\b|Subtasks?\b|Orchestrator|since/i);
  assert.equal(head.querySelector(".lp-more[data-act='line-menu']").textContent.trim(), "More");
  assert.equal(head.querySelector(".lp-stop-pill"), null, "Stop is there only while something runs");
  assert.ok(head.querySelector(".lp-meta > .pa-hd .pa-hd-btn.is-toggle"), "the Personal agent chip stays");
  line.running = true; line.status = "working";
  const busy = ui.document.createElement("div");
  busy.innerHTML = ui.context.lineHeadFlatHTML(ui.proj, line, "working");
  assert.ok(busy.querySelector(".lp-acts > .lp-stop-pill[data-verb='stop']"));
  line.running = false; line.status = "done";

  // 2. The raw-thread filters stay hidden.
  const bar = ui.document.querySelector("#lpFilters");
  assert.ok(bar.hidden && bar.innerHTML.trim() === "", "the filter row is empty and hidden");
  assert.equal(ui.document.querySelector("#linePage .sum-f"), null, "no counts buttons on the page");
  assert.equal(ui.document.querySelector("#linePage .sum-subs"), null, "no sub-Lines jump button");
  assert.equal(ui.ACT["focus-sublines"], undefined, "nothing is left to jump to the sub-Lines");
  assert.equal(ui.document.querySelector("#lpSteps"), null);

  // 3. A status filter left over from the raw thread view cannot hide anything in task view, where it has no button to clear it.
  ui.S.lineFilter = { line:slug, f:"review", known:new Set(), kept:new Set() };
  ui.context.applyLineFilter(line);
  assert.equal(ui.document.querySelectorAll("#linePage .lf-out").length, 0, "no stale filter in task view");
  assert.ok(ui.document.querySelector("#lpFilters").hidden);

  // 4. The raw thread keeps its status buttons (its only filter) but never the sub-Lines jump button.
  ui.S.lineRawThread = true;
  ui.context.applyLineFilter(line);
  const raw = ui.document.querySelector("#lpFilters");
  assert.ok(!raw.hidden && raw.querySelector("[data-act='line-filter']"), "raw thread still filters by status");
  assert.equal(raw.querySelector(".sum-subs"), null, "raw thread has no sub-Lines jump button");

  // 5. The CSS has no rules for the removed pieces and the sticky bar hides itself with nothing in it.
  const css = require("../helpers/source.js").source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /sum-subs/, "no .sum-subs CSS");
  assert.doesNotMatch(css, /lp-role-badge/, "no .lp-role-badge CSS");
  assert.match(css, /\.lp-stuck:not\(:has\(> :not\(\[hidden\]\)\)\)\s*\{\s*display:\s*none/, "an empty sticky bar leaves no gap");
});

test("the Line page's small parts line up: More with Stop, right-aligned Ask row", () => {
  const css = require("../helpers/source.js").source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  // "Show all" under an Ask and More in the head share .lp-more; the link's space above must not push the button down.
  assert.doesNotMatch(css, /(?:^|\})\s*\.lp-more\s*\{[^}]*margin/, "only the link has room above it");
  assert.match(css, /\.link\.lp-more\s*\{[^}]*margin-top/);
  assert.match(css, /\.ln-ask-row\s*\{[^}]*display:\s*flex[^}]*justify-content:\s*flex-end/);
});

test("opening the Work panel from a helper never slides the Line page sideways", () => {
  const css = require("../helpers/source.js").source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const viewRule = css.match(/(?:^|\})\s*body\.on-line\s+#view\s*\{([^}]*)\}/)?.[1] || "";
  assert.match(viewRule, /overflow:\s*hidden\b/, "the line page still clips its own overflow");
  assert.match(viewRule, /overflow-x:\s*clip\b/, "the panel's scrollIntoView cannot scroll the page sideways while it slides in");
});

test("the Line gives the Work panel its room on the same clock as the panel slide", () => {
  const line = {
    id:"panel-sync",
    slug:"panel-sync",
    title:"Panel sync",
    status:"working",
    branch:"1.5.2",
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Open this Work", when:"2026-12-10 08:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", agent:"codex", state:"done", when:"2026-12-10 08:01", out:"Done.", files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line });
  ui.S.panelShut = line.id;
  ui.context.reducedMotion = () => false;
  ui.context.replaceMarkdownLinks = s => String(s ?? "");
  ui.context.fillPanel = (p, l, s) => { ui.context.syncPanelHelpers(p, l, s); };
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  const page = ui.document.querySelector("#linePage"), main = page.querySelector(".lp-main"), panel = page.querySelector("#lpPanel");
  assert.ok(main && panel && panel.hidden, "the Line opens with the Work panel closed");

  const box = (left, width) => ({ left, width, right:left + width, top:0, height:0, bottom:0, x:left, y:0 });
  main.getBoundingClientRect = () => page.classList.contains("has-panel") ? box(327, 700) : box(327, 1113);
  panel.getBoundingClientRect = () => box(1027, 397);

  const seen = [];
  const animation = () => ({ cancel(){}, finished:Promise.resolve(), play(){}, pause(){} });
  main.animate = (frames, options) => { seen.push({ where:"line", frames, options }); return animation(); };
  panel.animate = (frames, options) => { seen.push({ where:"panel", frames, options }); return animation(); };

  ui.context.pickStep(line, line.stations[1], { scroll:false });

  assert.equal(seen.length, 2, "the Line and the panel both animate");
  const move = seen.find(x => x.where === "line"), slide = seen.find(x => x.where === "panel");
  const firstSlide = JSON.parse(JSON.stringify(slide.frames[0]));
  assert.deepEqual(firstSlide, { transform:"translateX(413px)", opacity:0.6 }, "the panel starts where the Line's old right edge was");
  assert.deepEqual(JSON.parse(JSON.stringify(move.frames)), [{ width:"1113px" }, { width:"700px" }], "the Line gives up exactly the room the panel takes");
  assert.equal(move.options.duration, slide.options.duration, "both run for the same time");
  assert.equal(move.options.easing, slide.options.easing, "both ease the same way, so they start and end together");
  assert.equal(slide.options.duration, 220);
});

test("closing the Work panel during its opening stops both entry animations before the Line flips back", () => {
  const line = {
    id:"panel-interrupt",
    slug:"panel-interrupt",
    title:"Panel interrupt",
    status:"working",
    branch:"1.5.2",
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Open this Work", when:"2026-12-10 08:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", agent:"codex", state:"done", when:"2026-12-10 08:01", out:"Done.", files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line });
  ui.S.panelShut = line.id;
  ui.context.reducedMotion = () => false;
  ui.context.replaceMarkdownLinks = s => String(s ?? "");
  ui.context.fillPanel = (p, l, s) => { ui.context.syncPanelHelpers(p, l, s); };
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  const page = ui.document.querySelector("#linePage"), main = page.querySelector(".lp-main"), panel = page.querySelector("#lpPanel");

  const box = (left, width) => ({ left, width, right:left + width, top:0, height:0, bottom:0, x:left, y:0 });
  main.getBoundingClientRect = () => page.classList.contains("has-panel") ? box(327, 700) : box(327, 1113);
  panel.getBoundingClientRect = () => box(1027, 397);

  const running = new Set(), cancelled = [];
  const animation = where => {
    const anim = { where, cancel(){ running.delete(anim); cancelled.push({ where, hasPanel:page.classList.contains("has-panel"), hidden:panel.hidden }); } };
    running.add(anim);
    return anim;
  };
  main.animate = () => animation("line");
  panel.animate = () => animation("panel");

  ui.context.pickStep(line, line.stations[1], { scroll:false });
  assert.equal(running.size, 2, "the opening starts the Line and the panel animations together");

  // The close button, 80 ms into the 220 ms entry, while both animations are still running.
  ui.ACT["panel-close"]();

  assert.deepEqual(cancelled.map(x => x.where).sort(), ["line", "panel"], "both entry animations stop when the panel closes");
  assert.ok(cancelled.every(x => x.hasPanel && !x.hidden), "the animations stop before the layout flips back, so nothing keeps animating the Line");
  assert.equal(running.size, 0, "no entry animation is left running after the panel is gone");
  assert.equal(page.classList.contains("has-panel"), false, "the Line is back to its full width straight away");
  assert.equal(panel.hidden, true, "the panel is closed");
});

test("reviewed-only tasks without a saved rating show a Rate control instead of an unsaved ★ score", async () => {
  const slug = "mark-reviewed-no-fake-star";
  const line = {
    id:slug,
    slug,
    title:"Reviewed without rating",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Explain how caching works", when:"2026-12-09 09:00", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", agent:"claude", state:"done", reviewed:true,
        when:"2026-12-09 09:02", out:"Caching stores computed results for reuse.", files:[], pictures:[],
      },
      { id:"ask-2", index:2, kind:"ask", text:"Check the review step", when:"2026-12-09 09:05", files:[], pictures:[] },
      {
        id:"work-2", index:3, kind:"review", isReview:true, label:"Review 1", agent:"codex", state:"done", reviewed:true,
        when:"2026-12-09 09:06", out:"Looks clean.", files:[], pictures:[],
      },
    ],
  };
  const ui = loadLineUi({ line, files:[] });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  // Task 1 (reviewed via Mark reviewed, no saved rating/userScore) shows unpressed Pic 3 thumbs (never a fake ★ score).
  const bar1 = ui.document.querySelector("#lt-task-ask-1 .lt-act-bar");
  assert.ok(bar1, "reviewed unrated task renders the Pic 3 action bar");
  assert.doesNotMatch(bar1.textContent, /★/, "never shows an unsaved ★ badge when no rating is saved");
  const goodBtn = bar1.querySelector("[data-act='lt-thumb-rate'][data-rating='good']");
  const badBtn = bar1.querySelector("[data-act='lt-thumb-rate'][data-rating='bad']");
  assert.equal(goodBtn.getAttribute("aria-pressed"), "false");
  assert.equal(badBtn.getAttribute("aria-pressed"), "false");

  // Clicking Thumbs Up saves via /rate and highlights the button.
  await ui.ACT["lt-thumb-rate"](goodBtn);
  const rateCall = ui.calls.find(c => c.url.endsWith("/rate"));
  assert.ok(rateCall, "clicking thumbs up calls /rate");
  assert.equal(rateCall.body.step, "work-1");
  assert.equal(rateCall.body.rating, "good");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 [data-act='lt-thumb-rate'][data-rating='good'].is-good"), "thumbs up stays highlighted after saving");

  // Clicking Thumbs Down opens the inline quick-feedback tray and sends feedback chip notes.
  await ui.ACT["lt-thumb-rate"](ui.document.querySelector("#lt-task-ask-1 [data-act='lt-thumb-rate'][data-rating='bad']"));
  const chip = ui.document.querySelector("#lt-task-ask-1 .lt-fb-tray [data-act='lt-fb-chip']");
  assert.ok(chip, "thumbs down reveals quick-feedback chips");
  await ui.ACT["lt-fb-chip"](chip);
  assert.equal(ui.calls.at(-1).url.endsWith("/rate"), true);
  assert.equal(ui.calls.at(-1).body.rating, "bad");
  assert.ok(ui.calls.at(-1).body.note, "feedback chip saves note with bad rating");

  // Review-only Work cannot be rated, so it omits rating thumbs.
  assert.equal(ui.document.querySelector("#lt-task-ask-2 [data-act='lt-thumb-rate']"), null, "review-only work does not offer rating thumbs");
});

// ---------- The drawn line (PE-1931, B1) ----------
function paintLine(line, over = {}) {
  const ui = loadLineUi({ line });
  Object.assign(ui.context, over);
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);
  return ui;
}
const askedLine = questions => ({ id:"q", slug:"q", title:"Question", status:"waiting", stations:[
  { id:"ask-1", kind:"ask", state:"done", text:"Design it", files:[], pictures:[] },
  { id:"work-1", kind:"work", state:"wait", asked:true, waitingReply:false, agent:"claude", questionRev:"r1", out:"", pictures:[], files:[], questions },
] });

test("a question stands on the line with its choices and a box, and its card carries the one Send", () => {
  const ui = paintLine(askedLine([{ id:"q1", text:"Folded, or open?", options:["Folded", "Open"], from:"claude" }]));
  const node = ui.document.querySelector("#lpTasks .ln-q.is-need");
  assert.ok(node.querySelector(".ln-nd .ln-gl.is-ask"), "the mark on the line asks");
  assert.equal(node.querySelector(".q-block p").textContent, "Folded, or open?");
  assert.deepEqual([...node.querySelectorAll(".q-opt")].map(b => b.dataset.a), ["Folded", "Open"]);
  assert.equal(node.querySelector(".q-input").getAttribute("placeholder"), "Or type a reply");
  assert.equal(node.querySelectorAll("[data-act='submit-q-topic']").length, 1);
  assert.equal(ui.document.querySelector("#lpPanel")?.dataset.step || "", "", "no panel opens over the same question");
});

test("one click on a choice answers a single question; words already typed wait for Send", () => {
  const ui = paintLine(askedLine([{ id:"q1", text:"Folded, or open?", options:["Folded", "Open"], from:"claude" }]));
  const sent = [];
  ui.context.__sent = sent;
  vm.runInContext("ACT['submit-q-topic'] = el => { __sent.push(el.dataset.q); };", ui.context);
  ui.ACT["pick-q-opt"](ui.document.querySelector("#lpTasks .q-opt"));
  assert.deepEqual(sent, ["q1"], "an empty box: the click is the answer");

  const typed = paintLine(askedLine([{ id:"q1", text:"Folded, or open?", options:["Folded", "Open"], from:"claude" }]));
  typed.context.__sent = [];
  vm.runInContext("ACT['submit-q-topic'] = el => { __sent.push(el.dataset.q); };", typed.context);
  typed.document.querySelector("#lpTasks .q-input").value = "but remember it";
  typed.ACT["pick-q-opt"](typed.document.querySelector("#lpTasks .q-opt"));
  assert.deepEqual(typed.context.__sent, [], "typed words are not lost to a click");

  const several = paintLine(askedLine([{ id:"q1", text:"One?", options:["A", "B"], from:"claude" }, { id:"q2", text:"Two?", options:["C", "D"], from:"claude" }]));
  several.context.__sent = [];
  vm.runInContext("ACT['submit-q-topic'] = el => { __sent.push(el.dataset.q); };", several.context);
  several.ACT["pick-q-opt"](several.document.querySelector("#lpTasks .q-opt"));
  assert.deepEqual(several.context.__sent, [], "several questions are sent together");
});

test("a question with no choices is a box alone", () => {
  const ui = paintLine(askedLine([{ id:"q1", text:"What should it say?", options:[], from:"claude" }]));
  assert.equal(ui.document.querySelector("#lpTasks .q-input").getAttribute("placeholder"), "Type a reply");
  assert.equal(ui.document.querySelector("#lpTasks .q-opts"), null);
});

test("Sub-Lines stand beside the request that started them, the ones still going with the newest", () => {
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"claude", out:state === "done" ? "Done it. More." : "", pictures:[], files:[], ...extra });
  const line = { id:"par", slug:"par", title:"Parent", status:"done", orchestratorRef:"PE-1", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"First", files:[], pictures:[] }, work("work-1", "done"),
    { id:"ask-2", kind:"ask", state:"done", text:"Second", files:[], pictures:[] }, work("work-2", "done"),
  ] };
  const sub = (id, key, parentWork) => ({ id, title:`Part ${id}`, slug:id, status:key, orchestratorWork:parentWork, stations:[work(`${id}-w`, key === "working" ? "active" : "done", { now:"Measuring" })] });
  const subs = [sub("a", "done", "work-1"), sub("b", "working", "work-1"), sub("c", "done", "work-2")];
  const ui = paintLine(line, { STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed" }, subLinesOf:() => subs, lineReviewed:() => true, isTodo:() => false, lineNeedsYou:() => false, orchAnswers:() => false, orchOwned:() => false, lineWorking:() => false, toReview:() => false, lineState:x => x.status, workRunning:x => x.status === "working" });
  const latest = ui.document.querySelector("#lt-task-ask-2 .ln-subs");
  assert.deepEqual([...latest.querySelectorAll("[data-sub-line]")].map(el => el.dataset.subLine).sort(), ["b", "c"]);
  assert.match(latest.querySelector("[data-sub-line='b']").textContent, /Part b\s*Measuring/);
  assert.ok(latest.querySelector("[data-sub-line='b'] .ln-gl.is-run"));
  assert.deepEqual([...ui.document.querySelectorAll("#lt-task-ask-1 [data-sub-line]")].map(el => el.dataset.subLine), ["a"], "finished Sub-Lines stay open by default under their request");
  assert.equal(ui.document.querySelector("#lpSubLines").innerHTML.trim(), "", "and the old list above the page is gone");
});

test("a stopped Sub-Line branches off the workflow step whose Work was its own, before the next step", () => {
  // The saved records of PE-1934 / PE-1935: a UI design workflow whose Design step (work-1) started a Sub-Line that stopped.
  const t0 = Date.parse("2026-12-10T10:15:31.055Z"), at = min => t0 + min * 60000;
  const work = (id, extra = {}) => ({ id, kind:"work", state:"done", agent:"pi", out:"Done it.", pictures:[], files:[], startedAt:at(0), endedAt:at(1), ...extra });
  const line = {
    id:"par", slug:"par", title:"Cloud website, two directions", status:"done", orchestratorRef:"PE-1934",
    workflow:{
      id:"ui-design", name:"UI design", state:"done", run:1, step1WorkId:"work-1", resultStepId:"work-3",
      steps:[
        { id:"design", name:"Design", state:"done", workId:"work-1", type:"normal", agent:"Pi", agentId:"pi", startedAt:at(0), endedAt:at(26) },
        { id:"review", name:"Walk through it", state:"done", workId:"work-2", type:"review", agent:"Codex", agentId:"codex", startedAt:at(26), endedAt:at(30) },
        { id:"fix-findings", name:"Fix what the walk-through found", state:"done", workId:"work-3", type:"normal", agent:"Pi", agentId:"pi", startedAt:at(31), endedAt:at(43) },
      ],
    },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Design a new website for cloud", when:"2026-12-10 10:15", files:[], pictures:[] },
      work("work-1"),
      { id:"ask-2", kind:"ask", state:"done", via:"Workflow", text:'Workflow "UI design": Walk through it.', when:"2026-12-10 10:41", files:[], pictures:[] },
      work("work-2", { agent:"codex", out:"Found two P1s." }),
      { id:"ask-3", kind:"ask", state:"done", via:"Workflow", text:'Workflow "UI design": Fix what the walk-through found.', when:"2026-12-10 10:46", files:[], pictures:[] },
      work("work-3", { out:"All checks pass." }),
    ],
  };
  const sub = {
    id:"sub", slug:"sub", title:"Cloud website, two directions", status:"stopped",
    orchestratedBy:"PE-1934", orchestratedBySlug:"par", orchestratorWork:"work-1", orchestratedCreatedAt:at(5),
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Design the new Cloud website", when:"2026-12-10 10:20", files:[], pictures:[] },
      work("work-1", { state:"off", off:"stopped", agent:"claude" }),
    ],
  };
  const overrides = { STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed" }, subLinesOf:() => [sub], lineReviewed:() => true, isTodo:() => false, lineNeedsYou:() => false, orchAnswers:() => false, orchOwned:() => false, lineWorking:() => false, toReview:() => false, lineState:x => x.status === "stopped" ? "error" : x.status, workRunning:x => x.status === "working" };
  const ui = paintLine(line, overrides);
  const design = ui.document.querySelector("#lpTasks .wf-step-row[data-wf-step='design']");
  const review = ui.document.querySelector("#lpTasks .wf-step-row[data-wf-step='review']");
  const fix = ui.document.querySelector("#lpTasks .wf-step-row[data-wf-step='fix-findings']");
  const subNode = ui.document.querySelector("#lpTasks .ln-subs [data-sub-line='sub']");
  assert.ok(design && review && fix, "the three workflow steps are drawn");
  assert.ok(subNode, "the stopped Sub-Line is drawn");
  assert.match(subNode.textContent, /Cloud website, two directions\s*Stopped/);
  const subRow = subNode.closest(".ln-n");
  assert.equal(subRow.previousElementSibling, design, "right after the Design step");
  assert.equal(subRow.nextElementSibling, review, "before the Walk through it step");
  const order = [...ui.document.querySelectorAll("#lpTasks .ln-n")];
  assert.ok(order.indexOf(subRow) < order.indexOf(fix), "the next steps stay below it");
  assert.equal(ui.document.querySelectorAll("#lpTasks [data-sub-line='sub']").length, 1, "it is shown once");
  assert.ok(ui.document.querySelector("#lpTasks #lt-task-ask-1").contains(subNode), "inside the request it left from");

  // With Show steps off there is no step row to leave from: it still shows, at the end of its request.
  const hidden = paintLine(line, overrides);
  hidden.context.WF = { rules:{ showSteps:false } };
  hidden.document.querySelector("#view").innerHTML = hidden.context.lineHTML(hidden.proj, hidden.S.route);
  hidden.context.paintLineLifecycle(hidden.proj, line);
  assert.equal(hidden.document.querySelectorAll("#lpTasks .wf-step-row").length, 0, "no step rows are drawn");
  assert.ok(hidden.document.querySelector("#lpTasks .ln-subs [data-sub-line='sub']"), "the stopped Sub-Line is still drawn");

  // Once marked reviewed, the finished Sub-Line keeps the same place right after Design and stays open by default.
  sub.status = "done"; sub.landed = true;
  sub.stations[1].reviewed = true;
  const doneUi = paintLine(line, { ...overrides, lineState:x => x.status });
  const doneSub = doneUi.document.querySelector("#lpTasks .ln-subs");
  assert.ok(doneSub && doneSub.querySelector("[data-sub-line='sub']"), "the finished Sub-Line stays open under Design");
  assert.equal(doneSub.previousElementSibling, doneUi.document.querySelector("#lpTasks .wf-step-row[data-wf-step='design']"), "still right after the Design step");
  // Clicking Collapse folds it to the compact strip while keeping the same place.
  doneUi.ACT["lt-subs"](doneSub.querySelector("[data-act='lt-subs']"));
  const foldedSub = doneUi.document.querySelector("#lpTasks .ln-subs");
  assert.ok(foldedSub && foldedSub.querySelector(".ln-names .lt-link[data-line='sub']"), "collapsing shows the compact Sub-Line name under Design");
  assert.equal(foldedSub.previousElementSibling, doneUi.document.querySelector("#lpTasks .wf-step-row[data-wf-step='design']"), "still right after the Design step when collapsed");
});

test("a Sub-Line at work branches off the step that started it, before the steps still to come", () => {
  // PE-1944: a UI design workflow whose Design step is running and has handed the design to a Sub-Line.
  const t0 = Date.parse("2026-12-10T15:22:00.000Z"), at = min => t0 + min * 60000;
  const line = {
    id:"par", slug:"par", title:"Flatter Home Timeline", status:"working", orchestratorRef:"PE-1944", route:"delegate", routeWhy:"The design goes to it whole.",
    workflow:{
      id:"ui-design", name:"UI design", state:"running", run:1, step1WorkId:"work-1",
      steps:[
        { id:"design", name:"Design", state:"running", workId:"work-1", type:"normal", agent:"Claude", agentId:"claude", startedAt:at(0) },
        { id:"review", name:"Walk through it", state:"next", type:"review" },
        { id:"fix-findings", name:"Fix what the walk-through found", state:"next", type:"normal", cond:"Only if the walk through it finds P0 or P1" },
      ],
    },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Design the Home page", when:"2026-12-10 15:22", files:[], pictures:[] },
      { id:"work-1", kind:"work", state:"active", agent:"claude", now:"Updating Orchestrator", out:"", pictures:[], files:[], startedAt:at(0) },
    ],
  };
  const sub = {
    id:"sub", slug:"sub", title:"New Home design with statistics", status:"working", orchestratedBy:"PE-1944", orchestratedBySlug:"par", orchestratorWork:"work-1", orchestratedCreatedAt:at(1),
    stations:[{ id:"work-1", kind:"work", state:"active", agent:"claude", now:"Thinking", out:"", pictures:[], files:[] }],
  };
  const other = { ...sub, id:"other", slug:"other", title:"From elsewhere", orchestratorWork:"work-9" };
  const overrides = subs => ({ STATE_TEXT:{ working:"Working" }, subLinesOf:() => subs, lineReviewed:() => false, isTodo:() => false, lineNeedsYou:() => false, orchAnswers:() => false, orchOwned:() => false, lineWorking:() => true, toReview:() => false, lineState:x => x.status, workRunning:x => x.status === "working" });
  const ui = paintLine(line, overrides([sub, other]));
  const steps = id => ui.document.querySelector(`#lpTasks .wf-step-row[data-wf-step='${id}']`);
  const row = ui.document.querySelector("#lpTasks .ln-subs [data-sub-line='sub']").closest(".ln-n");
  assert.equal(row.previousElementSibling, steps("design"), "right after the running step");
  assert.equal(row.nextElementSibling, steps("review"), "before the next step");
  assert.match(row.textContent, /The design goes to it whole\..*New Home design with statistics/, "with the words on why it was handed over");
  assert.equal(ui.document.querySelectorAll("#lpTasks [data-sub-line='sub']").length, 1, "it is shown once");
  const end = ui.document.querySelector("#lpTasks [data-sub-line='other']").closest(".ln-n");
  assert.equal(end.previousElementSibling, steps("fix-findings"), "one no step here started stays at the end of the request");
});

test("a stopped Sub-Line stays with the earlier request that started it, not with the newest", () => {
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"claude", out:"", pictures:[], files:[], ...extra });
  const line = { id:"par2", slug:"par2", title:"Parent", status:"done", orchestratorRef:"PE-2", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"First", files:[], pictures:[] }, work("work-1", "done"),
    { id:"ask-2", kind:"ask", state:"done", text:"Second", files:[], pictures:[] }, work("work-2", "done"),
  ] };
  const sub = (id, key, parentWork) => ({ id, title:`Part ${id}`, slug:id, status:key, orchestratorWork:parentWork, stations:[work(`${id}-w`, key === "stopped" ? "off" : key === "working" ? "active" : "done", { now:"Measuring" })] });
  const subs = [sub("s", "stopped", "work-1"), sub("w", "working", "work-1")];
  const ui = paintLine(line, { STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed" }, subLinesOf:() => subs, lineReviewed:() => true, isTodo:() => false, lineNeedsYou:() => false, orchAnswers:() => false, orchOwned:() => false, lineWorking:() => false, toReview:() => false, lineState:x => x.status === "stopped" ? "error" : x.status, workRunning:x => x.status === "working" });
  const latest = ui.document.querySelector("#lt-task-ask-2 .ln-subs");
  assert.deepEqual([...latest.querySelectorAll("[data-sub-line]")].map(el => el.dataset.subLine), ["w"], "the one still going is with the newest request");
  const earlier = ui.document.querySelector("#lt-task-ask-1 .ln-subs");
  assert.ok(earlier, "stopped Sub-Line is visible immediately under the earlier request that started it");
  assert.deepEqual([...earlier.querySelectorAll("[data-sub-line]")].map(el => el.dataset.subLine), ["s"], "the stopped one stays with its own request");
  assert.match(earlier.textContent, /Part s\s*Stopped/);
});

test("a draft not sent yet stays at the bottom, under the Sub-Lines still going", () => {
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"codex", out:"", pictures:[], files:[], ...extra });
  const line = { id:"par3", slug:"par3", title:"Parent", status:"working", orchestratorRef:"PE-3", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Price the servers", files:[], pictures:[] }, work("work-1", "active", { now:"Testing" }),
    { id:"ask-2", kind:"ask", state:"todo", unsent:true, via:"Not sent", text:"Use the cheapest one", files:[], pictures:[] },
  ] };
  const sub = (id, key) => ({ id, title:`Part ${id}`, slug:id, status:key, orchestratorWork:"gone", stations:[work(`${id}-w`, key === "working" ? "active" : "done", { now:"Measuring" })] });
  const subs = [sub("a", "working"), sub("b", "done")];
  const ui = paintLine(line, { STATE_TEXT:{ done:"Done", working:"Working" }, subLinesOf:() => subs, lineReviewed:() => false, isTodo:() => false, lineNeedsYou:() => false, orchAnswers:() => false, orchOwned:() => false, lineWorking:() => true, toReview:() => false, lineState:x => x.status, workRunning:x => x.status === "working" });
  const rows = [...ui.document.querySelectorAll("#lpTasks .lt-row")].map(el => el.id);
  assert.deepEqual(rows, ["lt-task-ask-1", "lt-task-ask-2"]);
  assert.deepEqual([...ui.document.querySelectorAll("#lt-task-ask-1 [data-sub-line]")].map(el => el.dataset.subLine).sort(), ["a", "b"], "the Sub-Lines stay with the request being worked on");
  assert.equal(ui.document.querySelector("#lt-task-ask-2 .ln-subs"), null, "nothing stands under the draft");
  assert.match(ui.document.querySelector("#lt-task-ask-2 .ln-draft-head").textContent, /Not sent/);
});

test("an archived Line has Back to lines where its box was", () => {
  const line = { id:"old", slug:"old", title:"Old", status:"done", archived:true, stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Do it", files:[], pictures:[] },
    { id:"work-1", kind:"work", state:"done", agent:"claude", out:"Done.", pictures:[], files:[] },
  ] };
  const ui = paintLine(line);
  const dock = ui.document.querySelector(".lp-dock.is-archived");
  assert.match(dock.textContent, /Archived/);
  assert.equal(dock.querySelector("textarea"), null);
});

test("answering a question during Step 1 keeps one workflow with the original request", () => {
  const line = { id:"reply", slug:"reply", title:"Homepage", status:"working", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Update the homepage", files:[], pictures:[] },
    { id:"work-7", kind:"work", state:"done", agent:"codex", out:"Ready to deploy.", files:[], pictures:[] },
    { id:"ask-2", kind:"ask", state:"done", text:"approve, do it", files:[], pictures:[] },
    { id:"work-8", kind:"work", state:"active", agent:"codex", now:"Checking the homepage", files:[], pictures:[] },
  ], workflow:{ id:"ui-design", name:"UI design", run:4, state:"running", step1WorkId:"work-8", steps:[
    { id:"design", name:"Design", state:"running", workId:"work-8", attempts:[{ workId:"work-7", state:"done" }, { workId:"work-8", state:"running" }] },
    { id:"review", name:"Walk through it", state:"next" },
    { id:"fix", name:"Fix findings", state:"next" },
  ] } };
  const ui = paintLine(line);
  const feed = ui.document.querySelector("#lpTasks");
  assert.equal(feed.querySelectorAll(".wf-step-row.is-run").length, 1);
  assert.equal(feed.querySelectorAll(".wf-step-row[data-wf-step='review']").length, 1);
  assert.equal(feed.textContent.split("approve, do it").length - 1, 1);
  const { tasks } = ui.context.groupLineTasks(ui.proj, line);
  assert.deepEqual(Array.from(tasks, t => t.id), ["ask-1"]);
  assert.deepEqual(Array.from(tasks[0].steers, s => s.id), ["ask-2"]);
  assert.equal(tasks[0].liveRun.s.id, "work-8");
});

test("a workflow that carries on after a later request moves below it, with the words sent to its step", () => {
  const line = { id:"late", slug:"late", title:"Late", status:"working", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Design it", files:[], pictures:[] },
    { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Designed.", pictures:[], files:[] },
    { id:"ask-2", kind:"ask", state:"done", text:"Build the first one", files:[], pictures:[] },
    { id:"work-2", kind:"work", label:"Work 2", state:"done", reviewed:true, agent:"claude", out:"Built.", pictures:[], files:[] },
    { id:"ask-3", kind:"ask", state:"done", via:"Workflow", text:"Workflow \"UI design\": Fix it.", files:[], pictures:[] },
    { id:"ask-4", kind:"ask", state:"done", text:"Fix the order too", files:[], pictures:[] },
    { id:"work-3", kind:"work", label:"Work 3", state:"active", agent:"claude", now:"Fixing", pictures:[], files:[] },
  ], workflow:{ state:"running", steps:[
    { id:"design", name:"Design", state:"done", workId:"work-1" },
    { id:"fix", name:"Fix", state:"running", workId:"work-3" },
  ] } };
  const ui = paintLine(line);
  const { tasks } = ui.context.groupLineTasks(ui.proj, line);
  assert.deepEqual(Array.from(tasks, t => t.id), ["ask-2", "ask-1"], "the request still being worked on is the last one");
  assert.deepEqual(Array.from(tasks[1].steers, s => s.id), ["ask-4"], "words sent before the step started stay with its request");
  const rows = [...ui.document.querySelectorAll("#lpTasks [id^='lt-task-']")].map(x => x.id);
  assert.equal(rows.at(-1), "lt-task-ask-1", "the running step is at the bottom of the page");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .wf-step-row.is-run"));
});

test("on a phone the Line's head gives the branch mark's room to the title", () => {
  const css = require("../helpers/source.js").source("apps/web/lines/line.css");
  assert.match(css, /@media \(max-width: 600px\) \{\n(?:  .*\n)*?  \.lp\.is-tasks-view \.lp-head-row \.lp-meta \{ display: none; \}/);
});

// ---------- PE-1938: your requests on a soft band, the agent in the circle, Not sent, three lines ----------
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, "");
const lineCss = () => stripComments(require("../helpers/source.js").source("apps/web/lines/line.css"));

test("Option B: every request of yours is a right-aligned tinted bubble, the newest the same colour, in light and dark", () => {
  const line = { id:"band", slug:"band", title:"Band", status:"done", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"First thing", when:"2026-12-07 09:00", files:[], pictures:[] },
    { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Done.", took:"3 min", pictures:[], files:[] },
    { id:"ask-2", kind:"ask", state:"done", text:"Second thing", when:"2026-12-09 09:00", files:[], pictures:[] },
    { id:"work-2", kind:"work", label:"Work 2", state:"done", reviewed:true, agent:"claude", out:"Done too.", took:"4 min", pictures:[], files:[] },
  ] };
  const ui = paintLine(line);
  const asks = [...ui.document.querySelectorAll("#lpTasks .ln-you")];
  assert.equal(asks.length, 2, "the earlier request and the newest");
  for (const node of asks) assert.ok(node.querySelector(":scope > .ln-bd > .ln-ask-row > .ln-said .ln-ask"), "the words sit inside the right-aligned bubble");
  assert.equal(ui.document.querySelectorAll("#lpTasks .ln-you.is-late").length, 1, "one newest request");
  const latest = ui.document.querySelector("#lpTasks .ln-you.is-late");
  assert.equal(latest.querySelector(".ln-bubble-foot > .ln-ask-tm").textContent, "Dec 9", "the date sits below the right-aligned bubble, shown on hover");

  const css = lineCss();
  assert.match(css, /\.ln-said \{[^}]*background: var\(--ln-tint\)[^}]*border-radius: 16px/, "a right-aligned rounded bubble");
  assert.match(css, /\.ln-you\.is-late \.ln-said \{[^}]*background: var\(--ln-tint-new\)/, "the newest keeps its token");
  assert.match(css, /\.ln-you\.is-unsent \.ln-said \{[^}]*border-top: 1px solid var\(--lt-ln2\)[^}]*outline: none/, "one not sent yet uses the Staged Draft Ledger hairline without a dashed box");
  assert.match(css, /--ln-tint: #[0-9A-Fa-f]{6};[^}]*--ln-tint-new: #[0-9A-Fa-f]{6};/, "light colours");
  const dark = require("../helpers/source.js").source("apps/web/lines/dark.css");
  assert.match(dark, /--ln-tint: #[0-9A-Fa-f]{6};[^}]*--ln-tint-new: #[0-9A-Fa-f]{6};[^}]*--ln-tint-ln: rgba/, "dark colours");
});

test("a note is the same right-aligned bubble as an Ask with hover timestamp", () => {
  const line = { id:"nb", slug:"nb", title:"Note bubble", status:"done", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"First thing", when:"2026-12-07 09:00", files:[], pictures:[] },
    { id:"note-1", kind:"note", state:"done", text:"My own words", when:"2026-12-07 09:30", files:[], pictures:[] },
  ] };
  const ui = paintLine(line);
  const note = ui.document.querySelector("#lpTasks .ln-note");
  assert.ok(note, "a note is its own node");
  assert.equal(note.querySelector(".ln-me"), null, "no Ask dot on a note");
  assert.ok(note.querySelector(".lp-note-words"), "its words are the note's own");
  const css = lineCss();
  assert.doesNotMatch(css, /\.ln-you[^{}]*::before \{[^}]*clip-path/, "no left-pointing bubble tail in Option B");
  assert.doesNotMatch(css, /\.ln-note[^{}]*::before \{[^}]*clip-path/, "a note has no tail");
  assert.match(css, /\.ln-note \.lp-note:not\(\.is-editing\) \{[^}]*background: var\(--ln-tint\)[^}]*border-radius: 16px/, "the same bubble as an Ask");
  assert.match(css, /\.ln-note \.lp-note:not\(\.is-editing\) \{[^}]*box-shadow: none/, "no outline: the note is the Ask's bubble");
  assert.match(css, /\.ln-ask-tm, \.ln-note-tm, \.ln-canvas-tm \{[^}]*opacity: 0/, "Ask, note, and canvas times are not always on show");
  assert.match(css, /\.ln-note:not\(\.is-editing-row\):hover \.ln-note-tm[^{]*\{[^}]*opacity: 1/, "it shows while the pointer is on the note");
  const noteFoot = note.querySelector(":scope > .ln-bd > .ln-ask-row + .ln-bubble-foot");
  assert.ok(noteFoot, "a non-editing note renders a below-bubble footer row right after .ln-ask-row");
  assert.ok(noteFoot.querySelector(":scope > .ln-note-tm + .lp-tools"), "a note's saved time sits immediately left of its borderless tools below the bubble");
  assert.equal(note.querySelector(".lp-note > .lp-tools"), null, "a feed note moves .lp-tools out of the bubble into the below-bubble footer");
  assert.equal(note.querySelector(".ln-ask-row > .ln-note-tm"), null, "a note's saved time no longer sits beside the bubble");
  // Legacy noteItem without omitTools keeps .lp-tools inside .lp-note untouched.
  const legacyNoteHtml = ui.context.noteItem(ui.proj, ui.proj.lines[0], ui.proj.lines[0].stations[1]);
  assert.match(legacyNoteHtml, /class="lp-tools /, "legacy noteItem keeps .lp-tools inside .lp-note");
  // Editing a note removes .ln-bubble-foot and restores .is-editing-row.
  ui.S.editNote = "nb/note-1";
  ui.context.paintLineLifecycle(ui.proj, ui.proj.lines[0]);
  const editingNote = ui.document.querySelector("#lpTasks .ln-note.is-editing-row");
  assert.ok(editingNote, "editing note keeps .is-editing-row");
  assert.equal(editingNote.querySelector(".ln-bubble-foot"), null, "editing note omits below-bubble footer");
});

test("Option B: a request shows three whole lines at 22px line-height (66px), never half-faded, and only a longer one has the arrow", () => {
  const css = lineCss();
  assert.match(css, /\.ln-ask:not\(\.is-all\) \{[^}]*max-height: 66px; overflow: hidden;/, "66px is three lines of 22px, on a phone too");
  assert.doesNotMatch(css, /\.ln-ask[^{}]*\{[^}]*mask/, "no request fades out half way down a line");

  const withText = text => paintLine({ id:"fold", slug:"fold", title:"Fold", status:"done", stations:[{ id:"ask-1", kind:"ask", state:"done", text, files:[], pictures:[] }] });
  const arrow = ui => ui.document.querySelector(".ln-said .lt-ask-toggle[data-act='lt-ask-toggle']");
  assert.ok(arrow(withText("one\ntwo\nthree")).hidden, "three lines: nothing more to open");
  const four = arrow(withText("one\ntwo\nthree\nfour"));
  assert.ok(!four.hidden, "four lines: the arrow opens the rest");
  assert.equal(four.textContent.trim(), "", "an arrow, not a word");
  assert.ok(four.querySelector(".lt-chev svg"));
  assert.equal(four.getAttribute("aria-label"), "Show all");
});

test("PE-1938: the agent doing a step sits in its running circle; a planned one is dimmed; no agent keeps the empty circle", () => {
  const line = { id:"who", slug:"who", title:"Who", status:"working", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Design it", files:[], pictures:[] },
    { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Designed.", pictures:[], files:[] },
    { id:"work-2", kind:"work", label:"Work 2", state:"active", agent:"antigravity", now:"Walking through it", pictures:[], files:[] },
  ], workflow:{ state:"running", steps:[
    { id:"design", name:"Design", state:"done", workId:"work-1", agentId:"claude" },
    { id:"walk", name:"Walk through it", state:"running", workId:"work-2", agentId:"antigravity", agent:"Antigravity" },
    { id:"check", name:"Check it", state:"next", agentId:"claude" },
    { id:"fix", name:"Fix what it found", state:"next", cond:"Only if it finds P0 or P1", agentId:"" },
  ] } };
  const doc = paintLine(line).document;
  const running = doc.querySelector("#lpTasks .wf-step-row.is-run .ln-gl.is-run");
  assert.ok(running.classList.contains("has-face"));
  assert.equal(running.querySelector(".av").dataset.agent, "antigravity", "the one doing it is in the circle");
  assert.match(running.getAttribute("aria-label"), /^Working, Antigravity$/);
  assert.equal(doc.querySelectorAll("#lpTasks .ln-gl.is-run").length, 1, "still one circle that turns");
  const planned = doc.querySelector("#lpTasks [data-wf-step='check'] .ln-gl.is-todo");
  assert.equal(planned.querySelector(".av")?.dataset.agent, "claude", "a step planned for an agent shows it");
  const none = doc.querySelector("#lpTasks [data-wf-step='fix'] .ln-gl.is-todo");
  assert.equal(none.querySelector(".av"), null, "no agent yet: the empty circle");
  assert.ok(!none.classList.contains("has-face"));

  // Without a workflow, the running Work's agent is in the circle too.
  const plain = paintLine({ id:"plain", slug:"plain", title:"Plain", status:"working", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Run it", files:[], pictures:[] },
    { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", now:"Working", pictures:[], files:[] },
  ] }).document;
  assert.equal(plain.querySelector("#lpTasks .ln-gl.is-run .av")?.dataset.agent, "claude");
  assert.equal(plain.querySelector("#lpTasks .ln-gl.is-run.has-face")?.getAttribute("aria-label"), "Working, Claude Code");

  const css = lineCss();
  assert.match(css, /\.ln-gl\.has-face \{[^}]*width: 20px; height: 20px;/, "compact 20px face inside the running ring");
  assert.match(css, /\.ln-nd \{[^}]*place-content: center;/, "the ring stays centered in its 22px column");
  assert.match(css, /\.ln-gl\.is-run::after \{[^}]*animation: ln-turn/, "the ring turns, the face does not");
});

test("Design 1 (Staged Draft Ledger): a request not sent yet has no dashed box, a 1px hairline header with Not sent + Edit/Delete, compact 16:10 attachment tiles, and a single launch bar", () => {
  const ask = { id:"ask-2", kind:"ask", state:"todo", unsent:true, via:"Not sent", canFinishUnsent:true, text:"Check it on the iPad in landscape", when:"2026-12-10 11:20", files:[
    { name:"image-186-3.png", path:"files/line/image-186-3.png", image:true },
    { name:"image-187-2.png", path:"files/line/image-187-2.png", image:true },
  ], pictures:[], refers:[] };
  const line = { id:"unsent", slug:"unsent", title:"Unsent", status:"done", stations:[
    { id:"ask-1", kind:"ask", state:"done", text:"Build it", files:[], pictures:[] },
    { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Built.", pictures:[], files:[] },
    ask,
  ] };
  const ui = paintLine(line, {
    fileEntry:(_p, path) => String(path || "").endsWith(".png") ? { path } : null,
    assetUrl:(_p, path) => `/asset/${path}`,
    runSplit:(p, l, s, face) => `<span class="run-split"><button type="button" class="btn sm run-main" data-act="unsent-run" data-face="${Boolean(face)}">Run with Claude Code</button></span>`,
    pasteSplit:() => '<span class="paste-split"><button type="button" class="btn sm" data-act="unsent-context">Paste with context</button></span>',
  });
  const doc = ui.document;
  const node = doc.querySelector("#lpTasks .ln-you.is-unsent");
  assert.ok(node, "the Ask is the node");
  assert.equal(node.dataset.step, "ask-2", "node exposes data-step for Canvas editing");
  assert.equal(doc.querySelector("#lpTasks .ln-unsent"), null, "no second node under it");
  assert.equal(node.querySelector(".ln-me"), null);

  // Header bar: hollow amber dot + Not sent on the left, Edit + Delete on the right.
  const head = node.querySelector(".ln-said > .ln-draft-head");
  assert.ok(head, "staged draft header sits at top of the ledger");
  assert.ok(head.querySelector(".ln-draft-state > .ln-draft-dot"), "hollow amber indicator dot");
  assert.equal(head.querySelector(".ln-draft-state .ln-tm").textContent, "Not sent");
  assert.deepEqual([...head.querySelectorAll(".ln-draft-head-r .unsent-own button")].map(b => b.dataset.act), ["unsent-edit", "unsent-drop"], "Edit and Delete sit quietly on the top header");
  assert.ok(head.querySelector("[data-act='unsent-drop'].is-danger"), "Delete carries danger hover styling");
  assert.match(node.querySelector(".ln-said .ln-ask").textContent, /Check it on the iPad in landscape/);

  // Compact 16:10 attachment tiles with tile footer filename + Canvas button.
  const tiles = [...node.querySelectorAll(".ln-said > .t-pics.is-draft-tiles > .t-pic")];
  assert.equal(tiles.length, 2, "two compact attachment tiles rendered");
  assert.equal(tiles[0].querySelector(".t-pic-foot .t-pic-name").textContent, "image-186-3.png");
  assert.equal(tiles[0].querySelector(".t-pic-foot [data-act='draw-picture'] span").textContent, "Canvas");
  assert.equal(tiles[0].querySelector(".t-pic-foot [data-act='draw-picture']").getAttribute("title"), "Edit on canvas");

  // Single-row launch bar: Run on left, Paste + Mark finished on right (Edit/Delete no longer duplicated here).
  const box = node.querySelector(".ln-bd > .ln-ask-row > .ln-said > .unsent-box.is-drawn");
  assert.ok(box, "launch bar stands under the Ask prose and tiles");
  assert.deepEqual([...box.querySelectorAll(".unsent-acts > *")].map(x => x.className), ["unsent-run", "unsent-sec"], "left primary run group and right secondary paste + finish group");
  assert.ok(box.querySelector(".unsent-acts > .unsent-run [data-act='unsent-run'][data-face='true']"), "Send leads with the agent's face");
  assert.deepEqual([...box.querySelectorAll(".unsent-acts > .unsent-sec > *")].map(x => x.dataset.act || x.className), ["paste-split", "unsent-finish"], "Paste and Mark finished sit on the right");
  assert.equal(box.querySelector(".unsent-finish-action span").textContent, "Mark finished & reviewed");
  assert.equal(box.querySelector("[data-act='unsent-edit'], [data-act='unsent-drop']"), null, "Edit and Delete live in the header, not duplicated in the launch bar");
  for (const gone of ["Not sent yet.", "Already completed elsewhere?", "Run it here, or paste it into your agent"]) assert.ok(!node.textContent.includes(gone), `${gone} is gone`);
  assert.equal(node.querySelector(".unsent-note, .unsent-about, footer.lp-unsent"), null);

  // When an active run can be steered, the header displays the steer readiness cue.
  const steering = paintLine({ ...line, running:true, runAgent:"claude" }, {
    runChoice:() => ({ a:{ id:"claude", name:"Claude Code" }, preset:null, name:"Claude Code", more:true, mode:"steer" }),
  }).document.querySelector("#lpTasks .ln-you.is-unsent .ln-draft-steer");
  assert.equal(steering?.textContent, "Ready to steer active run");

  // The same Ask where the person cannot finish it: no finish button, Edit and Delete stay in header.
  ask.canFinishUnsent = false;
  const plainNode = paintLine(line).document.querySelector("#lpTasks .ln-you.is-unsent");
  assert.deepEqual([...plainNode.querySelectorAll(".ln-draft-head .unsent-own button")].map(b => b.dataset.act), ["unsent-edit", "unsent-drop"]);
  assert.equal(plainNode.querySelector("[data-act='unsent-finish']"), null);

  // No agent PenEcho can run: Paste leads on the left as first child, with no empty run container before it.
  const pasteOnly = paintLine(line, { runSplit:() => '', pasteSplit:() => '<span class="paste-split"></span>' }).document.querySelector("#lpTasks .ln-you.is-unsent .unsent-acts");
  assert.equal(pasteOnly.firstElementChild.className, "paste-split");

  const css = lineCss();
  assert.match(css, /\.ln-you\.is-unsent \.ln-said \{[^}]*border-top: 1px solid var\(--lt-ln2\)[^}]*border-radius: 0[^}]*outline: none/, "no dashed cage, 1px top hairline");
  assert.match(css, /\.lt-feed \.is-drawn > \.unsent-acts \{ display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;/, "single-row launch bar");
  assert.match(css, /\.lt-feed \.is-drawn \.unsent-run \[data-act="unsent-run"\][^{]*\{[^}]*background: var\(--lt-ink\)[^}]*color: var\(--lt-bg\)/, "dark-ink primary Run button");
  assert.match(css, /\.lt-feed \.t-pics\.is-draft-tiles \.t-pic \.pic-preview \{[^}]*aspect-ratio: 16 \/ 10/, "16:10 compact attachment tiles");
  assert.match(css, /@container \(max-width: 520px\) \{\s*\.lt-feed \.t-pics\.is-draft-tiles \.t-pic \{ width: calc\(50% - 5px\)/, "2-up tiles and stacked launch bar on narrow containers");
  const dark = require("../helpers/source.js").source("apps/web/lines/dark.css");
  assert.match(dark, /:root\[data-mode="dark"\] \.lt-feed \.unsent-acts :is\(\.unsent-go, \.run-main, \.run-pick\) \{ background: var\(--lt-ink\); border-color: transparent; color: var\(--lt-bg\); \}/, "dark mode keeps crisp ink/bg contrast on primary Run button");
});

test("PE-1938: an Ask held for a computer, or for a busy penecho.ai line, takes the same Not sent layout: its card, then the quiet finish", () => {
  const cloud = require("../helpers/source.js").source("apps/web/lines/cloud.js");
  const from = cloud.indexOf("// Under a held card:"), to = cloud.indexOf("ACT['held-credits']");
  assert.ok(from > 0 && to > from, "the held-Ask code is found in cloud.js");
  const paintHeld = (held, { hosted = false, canFinish = true } = {}) => {
    const ask = { id:"ask-2", kind:"ask", state:"todo", unsent:true, via:"Not sent", canFinishUnsent:canFinish, held, text:"Check it on the iPad", when:"2026-12-10 11:20", files:[], pictures:[], refers:[] };
    const line = { id:"held", slug:"held", title:"Held", status:"done", stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Build it", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Built.", pictures:[], files:[] },
      ask,
    ] };
    const ui = loadLineUi({ line });
    Object.assign(ui.context, { HOSTED:hosted ? {} : false, runnableAgents:() => [{ id:"claude" }], runAgent:() => ({ id:"claude" }) });
    ui.S.computer = { id:"mac", runsAsks:true, agents:[{ id:"claude", ready:true }] };
    vm.runInContext(cloud.slice(from, to), ui.context);
    ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
    ui.context.paintLineLifecycle(ui.proj, line);
    return ui.document.querySelector("#lpTasks .ln-you.is-unsent");
  };
  const gone = ["Already completed elsewhere?", "Not sent yet."];
  for (const [what, held, opts, card] of [
    ["a computer, from the app", { reason:"computer", agent:"claude" }, {}, /starts after this project syncs/],
    ["a computer, from penecho.ai", { reason:"computer", agent:"claude", name:"Mac" }, { hosted:true }, /Waiting for your computer/],
    ["a busy line, from penecho.ai", { reason:"busy", where:"penecho.ai" }, { hosted:true }, /working on penecho\.ai/],
  ]) {
    const node = paintHeld(held, opts);
    assert.ok(node, `${what}: the Ask is the node`);
    assert.equal(node.querySelector(".ln-draft-head .ln-tm").textContent, "Not sent", `${what}: Not sent stands on the ledger header`);
    assert.equal(node.querySelector(".ln-draft-head .unsent-own"), null, `${what}: held card owns Take it back, no duplicate Edit/Delete`);
    assert.match(node.querySelector(".ln-said > .held-wait").textContent, card, `${what}: the card says why it waits`);
    const box = node.querySelector(".ln-said > .unsent-box.is-drawn");
    assert.ok(box, `${what}: the quiet row stands under the card`);
    assert.deepEqual([...box.querySelectorAll("button")].map(b => b.dataset.act), ["unsent-finish"], `${what}: only Mark finished, as before`);
    assert.equal(box.querySelector(".unsent-finish-action span").textContent, "Mark finished & reviewed");
    for (const word of gone) assert.ok(!node.textContent.includes(word), `${what}: "${word}" is gone`);
    assert.equal(node.querySelector("footer.lp-unsent, .unsent-finish-label"), null, `${what}: no old footer or label`);
    // Where the person cannot finish it, nothing is left under the card.
    const cannot = paintHeld(held, { ...opts, canFinish:false });
    assert.equal(cannot.querySelector(".unsent-box, .unsent-acts, footer.lp-unsent"), null, `${what}: no row without a finish`);
    assert.ok(cannot.querySelector(".held-wait"), `${what}: the card stays`);
  }

  // The older page, drawn the old way, is untouched.
  const ui = loadLineUi({ line:{ id:"x", slug:"x", stations:[] } });
  Object.assign(ui.context, { HOSTED:false, runnableAgents:() => [], runAgent:() => null });
  vm.runInContext(cloud.slice(from, to), ui.context);
  const old = parseHTML(`<div id="o">${ui.context.heldAskHTML(ui.proj, { id:"x" }, { id:"ask-1", unsent:true, canFinishUnsent:true, when:"2026-12-10 11:20", held:{ reason:"computer", agent:"claude" } })}</div>`).document.getElementById("o");
  assert.ok(old.textContent.includes("Already completed elsewhere?"));
  assert.ok(old.querySelector("footer.lp-unsent"));
});

// ---------- Design 2 (Structured Ledger): 760px column, unfolded results, unified headers, ledger, Pic 3 bar, Editorial Sign-Off ----------
test("Design 2: typography scale, 760px width, no decorative left accent bars, and semi-bold 14px result lead", () => {
  const css = lineCss();
  const rule = sel => [...css.matchAll(/(?<=^|\})\s*([^{}@]+)\{([^}]*)\}/g)].find(m => m[1].trim() === sel)?.[2] || "";
  assert.match(rule(".lp.is-tasks-view .lp-head .lp-head-row h1"), /font-size: 15px;[^}]*font-weight: 600;/, "15px title");
  assert.match(rule(".lt-feed"), /max-width: 760px;[^}]*font-size: 14px; line-height: 22px;/, "760px width and 14px/22px body");
  assert.match(rule(".ln-lead"), /font-size: 14px; font-weight: 600; line-height: 22px;/, "14px semi-bold result first sentence");
  assert.match(rule(".ln-ask"), /font-size: 14px; font-weight: 400; line-height: 22px;/, "14px regular right-aligned Ask");
  assert.match(rule(".lt-page-name"), /font-size: 12\.5px; font-weight: 500;/, "a preview's title");
  assert.match(rule(".lt-page-name"), /white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
  assert.match(rule(":is(.lt-res-left, .ln-runin) > b"), /font-weight: 600;/, "Left, Checked and Not checked");
  assert.match(rule(".lt-page-chosen"), /color: var\(--lt-grn\)/, "chosen check beside the preview title");
  assert.match(rule(".ln-q > .ln-bd > .ln-lead"), /font-weight: 600;/, "a question still stands out");
  assert.doesNotMatch(rule(".lt-steps"), /border-left/, "PE-1977: no decorative left vertical accent bar on expanded steps");
  assert.match(rule(".lt-res-md .md-quote, .lt-res-md .md-q, .lt-res-md blockquote"), /border-left: 0;/, "PE-1977: blockquotes inside results carry no left accent bar");
});

test("Design 2: top attribution header, never-clamped results, jump map and narrow Asks menu", () => {
  const longText = [
    "Reworked the entire layout pipeline so every turn fits a calm 760px conversation column without losing outputs.",
    "",
    "- Tightened the header from 68px to 48px and lowered the title to 15px semi-bold.",
    "- Lowered body text and Ask bubbles to 14px/22px with right-aligned tinted Ask bubbles.",
    "- Added centered multi-day dividers when a Line spans more than one day.",
    "- Replaced hidden earlier-request folders with a right-edge jump map on wide screens.",
    "- Added a header Asks jump button whenever the Line main pane is narrower than 860px.",
  ].join("\n");
  const line = {
    id:"long-conv", slug:"long-conv", title:"Long conversation", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"First ask", when:"2026-12-08 09:00", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", took:"1m 20s", when:"2026-12-08 09:02", out:longText, files:[], pictures:[] },
      { id:"ask-2", kind:"ask", state:"done", text:"Second ask", when:"2026-12-08 10:00", files:[], pictures:[] },
      { id:"work-2", kind:"work", label:"Work 2", state:"done", reviewed:true, agent:"claude", took:"40s", when:"2026-12-08 10:01", out:"Short answer.", files:[], pictures:[] },
      { id:"ask-3", kind:"ask", state:"done", text:"Third ask", when:"2026-12-09 11:00", files:[], pictures:[] },
      { id:"work-3", kind:"work", label:"Work 3", state:"done", reviewed:true, agent:"claude", took:"55s", when:"2026-12-09 11:01", out:"Another answer.", files:[], pictures:[] },
      { id:"ask-4", kind:"ask", state:"done", text:"Fourth ask", when:"2026-12-09 12:00", files:[], pictures:[] },
      { id:"work-4", kind:"work", label:"Work 4", state:"done", reviewed:false, agent:"antigravity", took:"2m 05s", when:"2026-12-09 12:03", out:longText, files:[], pictures:[] },
    ],
  };
  const ui = paintLine(line);
  ui.context.fillPanel = (p, l, s) => { ui.context.syncPanelHelpers(p, l, s); };
  // 1. Direct turns lead with clickable top agent attribution opening #lpPanel (without redundant .lt-time-link).
  const head1 = ui.document.querySelector("#lt-task-ask-1 .lt-jhead.is-direct");
  assert.ok(head1, "finished direct turn leads with top attribution header");
  assert.match(head1.querySelector(".lt-jhead-name").textContent, /Claude Code/);
  const ag1 = head1.querySelector("button.lt-jhead-l.lt-jhead-hit");
  assert.ok(ag1, "agent attribution side is a clickable button");
  assert.equal(ag1.dataset.act, "line-work");
  assert.equal(ag1.dataset.step, "work-1");
  assert.equal(head1.querySelector(".lt-time-link"), null, "redundant right-side detail link is removed");
  const title1 = ui.document.querySelector("#lt-task-ask-1 button.lt-res-head");
  assert.equal(title1.dataset.act, "line-work");
  assert.equal(title1.dataset.step, "work-1");
  ui.ACT["line-work"](ag1);
  assert.equal(ui.document.querySelector("#lpPanel").hidden, false, "clicking agent attribution opens Run details");
  assert.equal(ui.document.querySelector("#lpPanel").dataset.step, "work-1");
  assert.equal(ag1.getAttribute("aria-pressed"), "true");
  assert.equal(title1.getAttribute("aria-pressed"), "true");
  ui.ACT["line-work"](ag1);
  assert.equal(ui.document.querySelector("#lpPanel").hidden, true, "clicking agent attribution again toggles Run details closed");
  assert.equal(ag1.getAttribute("aria-pressed"), "false");

  // 2. Results are ALWAYS shown in full by default (never clamped/folded, even on older long turns).
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-res-txt.is-clamp"), null, "older long result is never clamped");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-res-all"), null, "no Show all fold button");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-res-points").querySelectorAll("li").length, 5, "all bullet points show by default");
  assert.equal(ui.document.querySelector("#lt-task-ask-4 .lt-res-txt.is-clamp"), null, "latest turn is never clamped");

  // 3. Jump map shows 4 marks on a 4-turn Line, and Asks button exposes menu items.
  const map = ui.document.querySelector("#lpMap");
  assert.ok(map && !map.hidden && map.classList.contains("has-asks"));
  assert.deepEqual([...map.querySelectorAll("button")].map(b => b.dataset.task), ["ask-1", "ask-2", "ask-3", "ask-4"]);
  const asksBtn = ui.document.querySelector("#lpAsksBtn");
  assert.ok(asksBtn && asksBtn.classList.contains("has-asks"), "Asks header button activates when 4+ asks exist");
  let menuItems = null;
  ui.context.openMenu = (_anchor, items) => { menuItems = items; };
  ui.ACT["line-asks-menu"](asksBtn);
  assert.deepEqual(Array.from(menuItems, i => i.label), ["First ask", "Second ask", "Third ask", "Fourth ask"]);
});

test("Design 2: unified workflow header, open step ledger, #lpPanel step switcher, Pic 3 actions and Editorial Sign-Off Undo", async () => {
  const slug = "wf-design2";
  const line = {
    id:slug, slug, title:"Design 2 workflow check", status:"done", topicPath:`lines/${slug}.md`,
    workflow:{
      id:"ui-design", name:"UI design", state:"done", run:1, step1WorkId:"work-1", resultStepId:"work-2",
      steps:[
        { id:"explore", name:"Explore", state:"done", workId:"work-1", type:"normal", agent:"Claude Code", agentId:"claude", durationMs:65000 },
        { id:"polish", name:"Polish", state:"done", workId:"work-2", type:"normal", agent:"Antigravity", agentId:"antigravity", durationMs:125000 },
        { id:"fix", name:"Fix", state:"skipped", why:"No P0 or P1 findings", type:"normal" },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Design three layout variants", when:"2026-12-10 10:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", state:"done", reviewed:false, agent:"claude", took:"1m 05s", out:"Explored three layout options.", files:[], pictures:[] },
      { id:"work-2", index:2, kind:"work", state:"done", reviewed:false, agent:"antigravity", took:"2m 05s", out:"Delivered all three variants.\n\n**Checked:**\n- ✓ Rendered at 1280px and 375px.\n\n**Not checked:**\n- Real iPad touch drag.", files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line, files:[] });
  ui.context.lineWorking = () => false;
  ui.context.canMarkReviewed = l => ui.context.LINE_STATUS.canMarkReviewed(l);
  ui.context.canReview = s => Boolean(s && s.kind === "work" && s.state === "done");
  ui.context.replaceMarkdownLinks = s => String(s ?? "");
  ui.context.fillPanel = (p, l, s) => { ui.context.syncPanelHelpers(p, l, s); };
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  // 1. Unified Workflow Header Bar + open 3-column aligned step ledger by default.
  const jhead = ui.document.querySelector("#lt-task-ask-1 .lt-jhead.is-wf");
  assert.ok(jhead, "workflow renders Unified Job Header Bar");
  assert.match(jhead.querySelector(".lt-jhead-name").textContent, /UI design/);
  assert.match(jhead.querySelector(".lt-jhead-sub").textContent, /2 of 3 steps ran/);
  const wfLeftBtn = jhead.querySelector("button.lt-jhead-l.lt-jhead-hit");
  assert.ok(wfLeftBtn, "workflow header left side is clickable when steps are inspectable");
  assert.equal(wfLeftBtn.dataset.act, "line-work");
  assert.equal(wfLeftBtn.dataset.step, "work-1");
  assert.equal(jhead.querySelector(".lt-time-link"), null, "redundant right-side detail link is removed from workflow header");
  const ledger = ui.document.querySelector("#lt-task-ask-1 .lt-ledger");
  assert.ok(ledger, "step ledger starts open by default");
  assert.equal(ledger.querySelectorAll(".lt-lrow").length, 3);
  assert.ok(ledger.querySelector(".lt-lrow[data-wf-step='explore'] .lt-lbadge.is-ok"), "completed step shows green check badge on avatar");
  assert.ok(ledger.querySelector(".lt-lrow[data-wf-step='explore'] .lt-lrow-agent"), "step shows agent pill inline");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-res.is-after-wf"), "final result separates cleanly beneath the ledger");
  assert.match(ui.document.querySelector("#lt-task-ask-1 .lt-res-checks .lt-proof").textContent, /✓ Checked[\s\S]*Rendered at 1280px/);
  assert.match(ui.document.querySelector("#lt-task-ask-1 .lt-res-checks .lt-not").textContent, /Not checked[\s\S]*Real iPad touch drag/);

  // 2. Steps ▾ collapses and re-expands the workflow step ledger.
  const toggle = jhead.querySelector(".lt-jhead-toggle");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  ui.ACT["lt-steps"](toggle);
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-ledger"), null, "clicking Steps collapses the ledger");
  ui.ACT["lt-steps"](ui.document.querySelector("#lt-task-ask-1 .lt-jhead-toggle"));
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-ledger"), "clicking Steps again re-expands the ledger");

  // 3. Clicking workflow header title opens #lpPanel with visible workflow eyebrow + step switcher <select> + Prev/Next.
  const wfLeftLive = ui.document.querySelector("#lt-task-ask-1 .lt-jhead.is-wf button.lt-jhead-l.lt-jhead-hit");
  ui.ACT["line-work"](wfLeftLive);
  const panel = ui.document.querySelector("#lpPanel");
  assert.equal(panel.hidden, false);
  assert.equal(panel.dataset.step, "work-1");
  assert.equal(wfLeftLive.getAttribute("aria-pressed"), "true");
  assert.match(ui.document.querySelector("#lppHead .lpp-wf-k").textContent, /UI design/);
  const sel = ui.document.querySelector("#lppHTabs .lpp-wf-sel");
  assert.ok(sel, "Node Detail panel renders workflow step switcher dropdown");
  assert.equal(sel.querySelectorAll("option").length, 2, "only inspectable steps appear in switcher");
  assert.equal(sel.value, "work-1");
  assert.ok(ui.document.querySelector("#lppHTabs [data-act='panel-work-next']"), "Next step button rendered");
  ui.ACT["panel-work-next"](ui.document.querySelector("#lppHTabs [data-act='panel-work-next']"));
  assert.equal(panel.dataset.step, "work-2", "Next button switches Node Detail panel to step 2");

  // 4. Editorial Sign-Off Rule marks all reviewed and supports Undo.
  const signoff = ui.document.querySelector("#lpTasks .lt-signoff.lt-rall");
  assert.ok(signoff && !signoff.classList.contains("is-done"));
  assert.match(signoff.textContent, /Ready for your sign-off/);
  line.stations[1].reviewed = true;
  line.stations[2].reviewed = true;
  ui.context.paintLineLifecycle(ui.proj, line);
  const signed = ui.document.querySelector("#lpTasks .lt-signoff.is-done");
  assert.ok(signed && signed.querySelector("[data-act='lt-unreview-line']"), "signed-off state renders Undo button");
  await ui.ACT["lt-unreview-line"](signed.querySelector("[data-act='lt-unreview-line']"));
  assert.ok(ui.calls.some(c => c.url.endsWith("/review") && c.body.reviewed === false), "Undo calls /review with reviewed:false");
});

test("files written during a stopped Work appear under that stopped Work, not the previous Work", () => {
  const slug = "stopped-work-designs";
  const t1 = Date.parse("2026-12-11T03:30:00.000Z");
  const t2 = Date.parse("2026-12-11T03:56:34.896Z");
  const t2End = Date.parse("2026-12-11T04:26:50.022Z");
  const t3 = Date.parse("2026-12-11T04:36:59.326Z");
  const tDesign = Date.parse("2026-12-11T05:07:12.920Z");
  const t3End = Date.parse("2026-12-11T05:08:35.844Z");
  const t4 = Date.parse("2026-12-11T05:08:48.723Z");
  const t4End = Date.parse("2026-12-11T05:53:16.920Z");
  const files = [
    { path:`files/${slug}/design-1-flow-strip.html`, mtime:tDesign, size:1000, kind:"page", title:"Flow Strip" },
    { path:`files/${slug}/design-2-structured-ledger.html`, mtime:tDesign + 8, size:1000, kind:"page", title:"Structured Ledger" },
    { path:`files/${slug}/design-3-quiet-capsule.html`, mtime:tDesign + 16, size:1000, kind:"page", title:"Quiet Capsule" },
  ];
  const line = {
    id:slug, slug, title:"redesign line detail page", status:"done", topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Implement Option B", when:"2026-12-11 03:56", files:[], pictures:[] },
      { id:"work-2", index:1, kind:"work", state:"done", reviewed:false, agent:"antigravity", took:"30 min", startedAt:t2, endedAt:t2End, out:"Implemented Option B on the default Line Detail page.", files:[], pictures:[] },
      { id:"ask-2", index:2, kind:"ask", state:"done", text:"Make 3 designs for me", when:"2026-12-11 04:36", files:[], pictures:[] },
      { id:"work-3", index:3, kind:"work", state:"off", off:"stopped", stopWhy:"stopped", reviewed:false, agent:"antigravity", startedAt:t3, endedAt:t3End, out:"", files:[], pictures:[] },
      { id:"ask-3", index:4, kind:"ask", state:"done", text:"OK, very good, the second design, implement it pls", when:"2026-12-11 05:08", files:[], pictures:[] },
      { id:"work-4", index:5, kind:"work", state:"done", reviewed:false, agent:"antigravity", took:"44 min", startedAt:t4, endedAt:t4End, out:"Implemented Design 2.", files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line, files });
  ui.context.lineWorking = () => false;
  ui.context.canMarkReviewed = l => ui.context.LINE_STATUS.canMarkReviewed(l);
  ui.context.canReview = s => Boolean(s && s.kind === "work" && s.state === "done");
  ui.context.replaceMarkdownLinks = s => String(s ?? "");
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const task1 = ui.document.querySelector("#lt-task-ask-1");
  const task2 = ui.document.querySelector("#lt-task-ask-2");
  const task3 = ui.document.querySelector("#lt-task-ask-3");
  assert.ok(task1 && task2 && task3, "all three tasks rendered");

  // Previous Work (work-2) must NOT show the 3 designs created during stopped work-3.
  assert.equal(task1.querySelectorAll("[data-output-grid] [data-path]").length, 0, "work-2 must not claim design pages written during stopped work-3");
  // Stopped Work (work-3) MUST show all 3 designs it wrote.
  const stoppedPages = Array.from(task2.querySelectorAll("[data-output-grid] [data-path]"), el => el.dataset.path);
  assert.deepEqual(new Set(stoppedPages), new Set(files.map(f => f.path)), "stopped work-3 shows the 3 design pages it wrote");
  // Subsequent Work (work-4) must NOT claim work-3's designs either.
  assert.equal(task3.querySelectorAll("[data-output-grid] [data-path]").length, 0, "work-4 must not claim work-3's design pages");

  // Also verify folded task outputs include stopped work-3's files, and discarded work does not leak to previous work.
  const tasks = ui.context.groupLineTasks(ui.proj, line, null).tasks;
  assert.equal(tasks[0].outputs.length, 0, "task 1 has no outputs");
  assert.deepEqual(new Set(tasks[1].outputs.map(o => o.path)), new Set(files.map(f => f.path)), "stopped task 2 outputs include its 3 design pages");
  assert.equal(tasks[2].outputs.length, 0, "task 3 has no outputs");

  // Discarded work: must neither show files on itself nor let adjacent works steal them.
  line.stations[3].off = "discarded";
  const discardedTasks = ui.context.groupLineTasks(ui.proj, line, null).tasks;
  assert.ok(discardedTasks.length >= 2);
  for (const dt of discardedTasks) assert.equal(dt.outputs.length, 0, "no task claims files from a discarded work");
  assert.ok(t1 < t2);
});

test("Sub-Lines Hairline Ledger: boxless rows, proportional progress rule, collapsible rationale, consistent agent attribution, clean live activity, and inline filters", () => {
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"claude", out:state === "done" ? "Done cleanly. Details." : "", pictures:[], files:[], ...extra });
  const line = {
    id:"hl-par", slug:"hl-par", title:"Parent Orchestrator", status:"working", orchestratorRef:"PE-2021",
    route:"split", routeWhy:"Parallelizing UI implementation and tests cuts wall-clock time in half.",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Build both tracks", files:[], pictures:[] },
      work("work-1", "active", { agent:"antigravity", now:"Coordinating tracks" }),
    ],
  };
  const subs = [
    {
      id:"s-wait", slug:"s-wait", title:"Design review question", status:"wait", orchestratorWork:"work-1",
      stations:[work("w-wait", "wait", { agent:"claude", asked:true, questionRev:"r1", questions:[{ id:"q1", text:"Keep drawer open?", options:["Yes (Recommended)", "No"], from:"claude" }] })],
    },
    {
      id:"s-run", slug:"s-run", title:"Verify mobile layout", status:"working", orchestratorWork:"work-1",
      stations:[work("w-run", "active", { agent:"codex", now:"Running F=/private/tmp/check.sh && node --test test/lines/line-detail-redesign.test.js", startedAt:Date.now() - 90_000 })],
    },
    {
      id:"s-done", slug:"s-done", title:"Line Detail fixes", status:"done", orchestratorWork:"work-1",
      stations:[work("w-done", "done", { agent:"pi", took:"24 min", out:"Implemented all five Line Detail fixes." })],
    },
    {
      id:"s-stop", slug:"s-stop", title:"Scroll benchmark", status:"stopped", orchestratorWork:"work-1",
      stations:[work("w-stop", "off", { off:"stopped", agent:"claude", took:"11m 05s", stopWhy:"Usage limit reached" })],
    },
  ];
  const overrides = {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working" },
    subLinesOf:() => subs,
    lineReviewed:x => x.status === "done",
    lineUnread:(_p, x) => x.id === "s-done",
    isTodo:() => false,
    lineNeedsYou:x => x.status === "wait",
    orchAnswers:() => false,
    orchOwned:() => false,
    lineWorking:x => x.status === "working",
    toReview:() => false,
    lineState:x => x.status === "stopped" ? "error" : x.status,
    workRunning:x => x.status === "working",
  };
  const ui = paintLine(line, overrides);
  const root = ui.document.querySelector("#lt-task-ask-1 .ln-subs.subl");
  assert.ok(root, "Sub-Lines section uses the Hairline Ledger (.subl) container");
  assert.equal(root.querySelector(".lt-lsub-card"), null, "legacy boxed Sub-Line cards are removed");

  // Header + proportional 2px progress rule
  assert.equal(root.querySelector(".subl-k")?.textContent.trim(), "Subtasks");
  const ratio = root.querySelector(".subl-ratio")?.textContent.replace(/\s+/g, " ").trim();
  assert.match(ratio, /1 needs you/);
  assert.match(ratio, /1 working/);
  assert.match(ratio, /1 stopped/);
  assert.match(ratio, /1 of 4 done/);
  const segs = [...root.querySelectorAll(".subl-rule .subl-seg")];
  assert.deepEqual(segs.map(el => [...el.classList].find(c => c.startsWith("is-"))), ["is-done", "is-working", "is-wait", "is-error"]);

  // Collapsible split rationale (open by default on active split, toggles with lt-subs-why)
  assert.ok(root.querySelector(".subl-why"), "split rationale is shown by default");
  const whyBtn = root.querySelector("[data-act='lt-subs-why']");
  assert.equal(whyBtn?.getAttribute("aria-expanded"), "true");
  ui.ACT["lt-subs-why"](whyBtn);
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .subl-why"), null, "clicking Hide why collapses rationale");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 [data-act='lt-subs-why']")?.getAttribute("aria-expanded"), "false");

  // Consistent agent attribution on ALL rows including working
  for (const id of ["s-wait", "s-run", "s-done", "s-stop"]) {
    const row = ui.document.querySelector(`#lt-task-ask-1 [data-sub-line='${id}']`);
    assert.ok(row.querySelector(".subl-meta .av"), `${id} shows owner avatar in column 3`);
    assert.ok(row.querySelector(".subl-meta .subl-ag-name")?.textContent.trim(), `${id} shows owner name in column 3`);
  }

  // Inline unread dot sits inside .subl-title-line beside .subl-title
  const doneRow = ui.document.querySelector("#lt-task-ask-1 [data-sub-line='s-done']");
  assert.ok(doneRow.querySelector(".subl-title-line .subl-unread"), "unread dot sits inline inside title line");

  // Raw shell path is cleaned into readable live activity summary
  const runRow = ui.document.querySelector("#lt-task-ask-1 [data-sub-line='s-run']");
  const runSay = runRow.querySelector(".subl-say")?.textContent.trim() || "";
  assert.doesNotMatch(runSay, /\/private\/tmp|F=/, "raw shell path does not leak into Sub-Line live activity");
  assert.ok(runRow.querySelector(".subl-st .ln-gl.is-run"), "working row keeps semantic .ln-gl.is-run glyph");

  // Stopped row includes Retry + Inspect partial work actions
  const stopRow = ui.document.querySelector("#lt-task-ask-1 [data-sub-line='s-stop']");
  assert.ok(stopRow.querySelector(".subl-extra [data-act='line-do'][data-verb='retry'][data-line='s-stop']"), "stopped Sub-Line offers inline Retry");
  assert.ok(stopRow.querySelector(".subl-extra [data-act='open-line'][data-line='s-stop']"), "stopped Sub-Line offers Inspect partial work");

  // Inline filter strip appears at 4+ active Sub-Lines and filters rows
  const filters = ui.document.querySelector("#lt-task-ask-1 .subl-filters");
  assert.ok(filters, "inline filter strip appears automatically at 4+ Sub-Lines");
  ui.ACT["lt-subs-filter"](filters.querySelector("[data-filter='attention']"));
  assert.deepEqual(
    [...ui.document.querySelectorAll("#lt-task-ask-1 [data-sub-line]")].map(el => el.dataset.subLine),
    ["s-wait", "s-stop"],
    "Needs attention filter shows wait and stopped rows only"
  );
  ui.ACT["lt-subs-filter"](ui.document.querySelector("#lt-task-ask-1 .subl-filters [data-filter='done']"));
  assert.deepEqual(
    [...ui.document.querySelectorAll("#lt-task-ask-1 [data-sub-line]")].map(el => el.dataset.subLine),
    ["s-done"],
    "Done filter shows done rows only"
  );
  ui.ACT["lt-subs-filter"](ui.document.querySelector("#lt-task-ask-1 .subl-filters [data-filter='all']"));
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-1 [data-sub-line]").length, 4, "All filter restores all 4 rows");
});

test("Sub-Lines Hairline Ledger: settled all-done strip expands to full hairline rows and archived footer toggles cleanly", () => {
  const work = (id, extra = {}) => ({ id, kind:"work", state:"done", agent:"codex", took:"12 min", out:"All checks pass.", pictures:[], files:[], ...extra });
  const line = {
    id:"hl-done", slug:"hl-done", title:"Settled Parent", status:"done", orchestratorRef:"PE-2022",
    route:"split", routeWhy:"Independent modules ran in parallel.",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Finish both", files:[], pictures:[] },
      work("work-1", { agent:"antigravity" }),
    ],
  };
  const subs = [
    { id:"d1", slug:"d1", title:"Part one", status:"done", orchestratorWork:"work-1", stations:[work("d1-w", { agent:"codex", took:"10 min", out:"Part one ready." })] },
    { id:"d2", slug:"d2", title:"Part two", status:"done", orchestratorWork:"work-1", stations:[work("d2-w", { agent:"claude", took:"14 min", out:"Part two ready." })] },
    { id:"arch1", slug:"arch1", title:"Old draft", status:"done", archived:true, orchestratorWork:"work-1", stations:[work("a1-w")] },
  ];
  const ui = paintLine(line, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed" },
    subLinesOf:() => subs,
    lineReviewed:() => true,
    isTodo:() => false,
    lineNeedsYou:() => false,
    orchAnswers:() => false,
    orchOwned:() => false,
    lineWorking:() => false,
    toReview:() => false,
    lineState:x => x.status,
    workRunning:() => false,
  });

  // Settled direct turns with active Sub-Lines keep Sub-Lines open by default (full hairline rows + why rationale)
  const root = ui.document.querySelector("#lt-task-ask-1 .ln-subs.subl");
  assert.ok(root, "settled Sub-Lines render open immediately without clicking Steps");
  assert.equal(root.querySelector(".subl-filters"), null, "filter strip is hidden under 4 Sub-Lines");
  assert.match(root.querySelector(".subl-ratio")?.textContent || "", /2 of 2 done/);
  assert.ok(root.querySelector(".subl-rule .subl-seg.is-done"), "settled state keeps solid green 2px progress rule");
  assert.ok(root.querySelector(".subl-why"), "split rationale stays open by default on settled Sub-Lines");
  assert.equal(root.querySelectorAll("[data-sub-line]").length, 2, "full Hairline Ledger rows render open by default");
  assert.equal(root.querySelector("[data-sub-line='d1'] .subl-say"), null, "done Subtask row omits .subl-say summary text");
  assert.equal(root.querySelector("[data-sub-line='d2'] .subl-say"), null, "done Subtask row omits .subl-say summary text");
  assert.equal(root.querySelector("[data-act='lt-subs']")?.getAttribute("aria-expanded"), "true");

  // Collapse folds to compact strip, and Expand outcomes re-opens full hairline rows
  ui.ACT["lt-subs"](root.querySelector("[data-act='lt-subs']"));
  const collapsed = ui.document.querySelector("#lt-task-ask-1 .ln-subs.subl");
  assert.equal(collapsed.querySelector("[data-act='lt-subs']")?.getAttribute("aria-expanded"), "false");
  assert.deepEqual([...collapsed.querySelectorAll(".subl-settled.ln-names .lt-link")].map(el => el.dataset.line), ["d1", "d2"]);
  ui.ACT["lt-subs"](collapsed.querySelector("[data-act='lt-subs']"));
  const expanded = ui.document.querySelector("#lt-task-ask-1 .ln-subs.subl");
  assert.equal(expanded.querySelectorAll("[data-sub-line]").length, 2, "Expand outcomes restores full Hairline Ledger rows");
  assert.equal(expanded.querySelector("[data-act='lt-subs']")?.getAttribute("aria-expanded"), "true");

  // Archived footer toggles cleanly
  const archBtn = expanded.querySelector("[data-act='sublines-archived']");
  assert.ok(archBtn, "archived toggle is present");
  assert.equal(expanded.querySelector(".subl-arch-list"), null);
  ui.ACT["sublines-archived"](archBtn);
  assert.deepEqual(
    [...ui.document.querySelectorAll("#lt-task-ask-1 .subl-arch-list [data-line]")].map(el => el.dataset.line),
    ["arch1"]
  );
});

test("Sub-Lines Hairline Ledger CSS stays boxless (1px hairline dividers only) and keeps mobile recommendations visible", () => {
  const css = require("../helpers/source.js").source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.subl-rule\b/, "line.css defines the 2px proportional progress rule");
  assert.match(css, /\.subl-row\b[^}]*border-bottom:\s*1px solid/, "Hairline Ledger rows use 1px bottom hairlines");
  assert.doesNotMatch(css, /\.ln-sub\.lt-lsub-card\b/, "legacy boxed .lt-lsub-card CSS is removed");
  assert.doesNotMatch(css, /\.subl-row\s*\{[^}]*background:/, "Hairline Ledger rows have no card background fill");
});

test("Sub-Lines Hairline Ledger: read-only omits retry, archived-only shows None active, and workflow auto step uses Hairline Ledger", () => {
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"claude", out:"", pictures:[], files:[], ...extra });
  const baseOverrides = subs => ({
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working" },
    subLinesOf:() => subs,
    lineReviewed:x => x.status === "done",
    isTodo:() => false,
    lineNeedsYou:() => false,
    orchAnswers:() => false,
    orchOwned:() => false,
    lineWorking:x => x.status === "working",
    toReview:() => false,
    lineState:x => x.status === "stopped" ? "error" : x.status,
    workRunning:x => x.status === "working",
  });

  // 1. Read-only mode omits inline Retry button on stopped Sub-Line while keeping Inspect partial work
  const roLine = {
    id:"ro-par", slug:"ro-par", title:"Read-only parent", status:"done", orchestratorRef:"PE-2023",
    stations:[{ id:"ask-1", kind:"ask", state:"done", text:"Run", files:[], pictures:[] }, work("work-1", "done")],
  };
  const roSub = { id:"ro-s", slug:"ro-s", title:"Stopped part", status:"stopped", orchestratorWork:"work-1", stations:[work("ro-w", "off", { off:"stopped", agent:"codex" })] };
  const roUi = paintLine(roLine, { ...baseOverrides([roSub]), HOSTED:{ read:true, onComputer:false } });
  const roStopRow = roUi.document.querySelector("#lt-task-ask-1 [data-sub-line='ro-s']");
  assert.ok(roStopRow, "stopped Sub-Line renders in read-only mode");
  assert.equal(roStopRow.querySelector("[data-act='line-do'][data-verb='retry']"), null, "read-only mode omits Retry");
  assert.ok(roStopRow.querySelector(".subl-extra [data-act='open-line'][data-line='ro-s']"), "read-only mode still allows inspecting the Sub-Line");

  // 2. Archived-only Sub-Lines show None active + expandable archived list
  const archLine = {
    id:"arch-par", slug:"arch-par", title:"Archived-only parent", status:"done", orchestratorRef:"PE-2024",
    stations:[{ id:"ask-1", kind:"ask", state:"done", text:"Old split", files:[], pictures:[] }, work("work-1", "done")],
  };
  const archSub = { id:"only-arch", slug:"only-arch", title:"Archived audit", status:"done", archived:true, orchestratorWork:"work-1", stations:[work("aw", "done")] };
  const archUi = paintLine(archLine, baseOverrides([archSub]));
  archUi.ACT["lt-steps"](archUi.document.querySelector("#lt-task-ask-1 .lt-wk"));
  const archRoot = archUi.document.querySelector("#lt-task-ask-1 .ln-subs.subl");
  assert.ok(archRoot, "archived-only renders Hairline Ledger");
  assert.match(archRoot.querySelector(".subl-ratio")?.textContent || "", /None active/);
  archUi.ACT["sublines-archived"](archRoot.querySelector("[data-act='sublines-archived']"));
  assert.deepEqual([...archUi.document.querySelectorAll("#lt-task-ask-1 .subl-arch-list [data-line]")].map(el => el.dataset.line), ["only-arch"]);

  // 3. Workflow auto step renders Hairline Ledger with .wf-sub-part buttons and proportional progress rule
  const wfLine = {
    id:"wf-auto-par", slug:"wf-auto-par", title:"Workflow Auto Parent", status:"working", orchestratorRef:"PE-2025",
    route:"split", routeWhy:"Split review into two tracks.",
    workflow:{
      id:"coding", name:"Coding task", state:"running", run:1, step1WorkId:"work-1",
      steps:[{ id:"review", name:"Review", state:"running", workId:"work-1", type:"auto", agent:"Codex", agentId:"codex" }],
    },
    stations:[{ id:"ask-1", kind:"ask", state:"done", text:"Review it", files:[], pictures:[] }, work("work-1", "active", { agent:"codex" })],
  };
  const wfSubs = [
    { id:"wf-p1", slug:"wf-p1", title:"Code review", status:"working", orchestratorWork:"work-1", stations:[work("p1-w", "active", { agent:"claude", now:"Checking diff" })] },
    { id:"wf-p2", slug:"wf-p2", title:"Acceptance review", status:"done", orchestratorWork:"work-1", stations:[work("p2-w", "done", { agent:"pi", took:"3 min", out:"Looks clean." })] },
  ];
  const wfUi = paintLine(wfLine, baseOverrides(wfSubs));
  const wfParts = wfUi.document.querySelector("#lt-task-ask-1 .wf-sub-parts.subl");
  assert.ok(wfParts, "workflow auto step uses Hairline Ledger");
  assert.equal(wfParts.querySelectorAll(".subl-rule .subl-seg").length, 2, "workflow auto step shows proportional progress rule");
  assert.deepEqual([...wfParts.querySelectorAll(".wf-sub-part")].map(el => el.dataset.line), ["wf-p1", "wf-p2"]);
});

test("latest unsent request stays at the bottom below the sign-off bar for earlier finished work", () => {
  const line = {
    id:"unsent-bottom", slug:"unsent-bottom", title:"Android version", status:"done", topicPath:"lines/unsent-bottom.md",
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Build the iOS version", when:"2026-12-11 07:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", state:"done", reviewed:false, agent:"claude", took:"5 min", out:"iOS version is ready.", files:[], pictures:[] },
      { id:"ask-2", index:2, kind:"ask", state:"todo", unsent:true, text:"OK, pls make an android version", when:"2026-12-11 07:10", files:[], pictures:[] },
    ],
  };
  const ui = loadLineUi({ line, files:[] });
  ui.context.lineWorking = () => false;
  ui.context.canMarkReviewed = l => ui.context.LINE_STATUS.canMarkReviewed(l);
  ui.context.canReview = s => Boolean(s && s.kind === "work" && s.state === "done");
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const feed = ui.document.querySelector("#lpTasks");
  const firstTask = feed.querySelector("#lt-task-ask-1");
  const signoff = feed.querySelector(".lt-signoff.lt-rall");
  const unsentTask = feed.querySelector("#lt-task-ask-2");
  assert.ok(firstTask && signoff && unsentTask, "earlier task, sign-off bar, and latest unsent request all render");

  const order = [...feed.querySelectorAll("#lt-task-ask-1, .lt-signoff, #lt-task-ask-2")];
  assert.deepEqual(order, [firstTask, signoff, unsentTask], "sign-off bar for earlier work appears before the trailing unsent request");
  assert.ok(feed.lastElementChild.contains(unsentTask), "latest unsent request is inside the bottom block of #lpTasks");

  // Once the earlier finished work is marked reviewed, the signed-off bar also stays above the trailing unsent request.
  line.stations[1].reviewed = true;
  ui.context.paintLineLifecycle(ui.proj, line);
  const doneSignoff = feed.querySelector(".lt-signoff.is-done");
  const unsentAfter = feed.querySelector("#lt-task-ask-2");
  assert.ok(doneSignoff && unsentAfter, "signed-off bar and unsent request both render");
  const doneOrder = [...feed.querySelectorAll("#lt-task-ask-1, .lt-signoff, #lt-task-ask-2")];
  assert.deepEqual(doneOrder, [feed.querySelector("#lt-task-ask-1"), doneSignoff, unsentAfter], "signed-off bar stays above the trailing unsent request");
  assert.ok(feed.lastElementChild.contains(unsentAfter), "latest unsent request remains at the bottom after sign-off");
});

test("Code Block Display renders header bar with language, Refer (@) and Copy actions, and both actions work", async () => {
  const line = {
    id:"code-display", slug:"code-display", title:"Summary Layout", status:"done", topicPath:"lines/code-display.md",
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Show the summary layout", files:[], pictures:[] },
      {
        id:"work-1", index:1, kind:"work", state:"done", reviewed:false, agent:"claude", took:"1m 12s",
        out:"Summary layout below.\n\n```text\n[ Conditional ] Needs you\n[ Always ]      Recent lines\n```",
        files:[], pictures:[],
      },
    ],
  };
  const ui = loadLineUi({ line, files:[] });
  ui.context.texPrep = s => String(s ?? "");
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/markdown.js"), ui.context, { filename:"markdown.js" });
  let copied = "";
  ui.context.copyText = async (txt) => { copied = txt; };
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const fig = ui.document.querySelector("#lt-task-ask-1 .lt-res-md figure.md-code");
  assert.ok(fig, "fenced code renders as figure.md-code inside result");
  assert.equal(fig.querySelector(".md-code-lang").textContent, "text");
  const referBtn = fig.querySelector("[data-act='refer-code']");
  const copyBtn = fig.querySelector("[data-act='copy-code']");
  assert.ok(referBtn && copyBtn, "code block header includes both @ refer and copy actions");

  await ui.ACT["copy-code"](copyBtn);
  assert.match(copied, /\[ Conditional \] Needs you/);

  // Refer inserts fenced snippet into the real dock composer input rendered by lineHTML
  const input = ui.document.querySelector(".lp-dock .cmp-input");
  assert.ok(input, "lineHTML renders the dock composer input");
  await ui.ACT["refer-code"](referBtn);
  assert.match(input.value, /```text\n\[ Conditional \] Needs you/);

  const chat = ui.document.createElement('section');
  chat.className = 'bt-chat';
  chat.innerHTML = '<div class="bt-box"><textarea></textarea></div>';
  chat.appendChild(fig);
  const taskDraft = input.value;
  await ui.ACT['refer-code'](referBtn);
  assert.equal(chat.querySelector('textarea').value, taskDraft);
  assert.equal(input.value, taskDraft, 'chat references leave the task draft untouched');
});

test("Parallel Sub-Lines Gantt bars show proportional agent widths and quota auto-switch note, and CSS obeys PE-1984 (no left accent bars or underlines)", () => {
  const css = require("../helpers/source.js").source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /\.hp-says\s*\{[^}]*border-left:\s*[1-9]/, "Design 3 removes decorative left accent bar on .hp-says");
  assert.doesNotMatch(css, /\.lpp-tab\[aria-selected="true"\]\s*\{[^}]*border-bottom/, "Panel tabs use pill tint instead of underline");
  assert.doesNotMatch(css, /\.subl-fbtn\[aria-pressed="true"\]\s*\{[^}]*border-bottom/, "Sub-Line filter tabs use pill tint instead of underline");

  const t0 = Date.parse("2026-12-11T08:00:00Z"), m = n => t0 + n * 60000;
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"claude", out:"", pictures:[], files:[], ...extra });
  const wfLine = {
    id:"wf-gantt", slug:"wf-gantt", title:"Large feature", status:"done", orchestratorRef:"PE-2030",
    workflow:{
      id:"large-feature", name:"Large feature", state:"done", run:1, step1WorkId:"work-1", resultStepId:"work-1",
      steps:[{ id:"build", name:"Build", state:"done", workId:"work-1", type:"auto", agent:"Claude Code", agentId:"claude", startedAt:m(0), endedAt:m(10) }],
    },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Build auth and UI", files:[], pictures:[] },
      work("work-1", "done", { startedAt:m(0), endedAt:m(10), out:"Both tracks finished." }),
    ],
  };
  const subs = [
    {
      id:"s1", slug:"s1", title:"Auth migration", status:"done", orchestratorWork:"work-1",
      stations:[
        work("s1-w1", "off", { off:"stopped", stopWhy:"limit", agent:"claude", startedAt:m(0), endedAt:m(3) }),
        work("s1-w2", "done", { agent:"codex", startedAt:m(3), endedAt:m(9), out:"Migrated token tables." }),
      ],
    },
    {
      id:"s2", slug:"s2", title:"Frontend state", status:"done", orchestratorWork:"work-1",
      stations:[work("s2-w1", "done", { agent:"antigravity", startedAt:m(0), endedAt:m(6), out:"Wired session hooks." })],
    },
  ];
  const ui = paintLine(wfLine, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working" },
    subLinesOf:() => subs,
    lineReviewed:() => true, isTodo:() => false, lineNeedsYou:() => false,
    orchAnswers:() => false, orchOwned:() => false, lineWorking:() => false,
    toReview:() => false, lineState:() => "done", workRunning:() => false,
  });
  const bars = ui.document.querySelectorAll("#lt-task-ask-1 .lt-gr-b");
  assert.equal(bars.length, 2, "parallel Sub-Lines render frameless Gantt bars");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-gr-b .g-cut"), "quota-switched segment carries the cut fade mask");
  assert.match(ui.document.querySelector("#lt-task-ask-1 .lt-g-why")?.textContent || "", /reached its usage limit.*carried on from there/i);
  assert.ok(ui.document.querySelector("#lt-task-ask-1 [data-act='wf-helper'][data-tab='sublines']"), "Compare in panel link opens the Sub-Lines panel tab");
});

test("Relay Baton, bidirectional Causal Echo, and dynamic Living Jump Map Relay Trace work across workflow and multi-run turns", () => {
  const t0 = Date.parse("2026-12-11T08:00:00Z"), m = n => t0 + n * 60000;
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"claude", out:"", pictures:[], files:[], ...extra });
  const line = {
    id:"relay-line", slug:"relay-line", title:"Relay provenance", status:"done",
    workflow:{
      id:"coding", name:"Coding", state:"done", run:1, step1WorkId:"work-1", resultStepId:"work-3",
      steps:[
        { id:"build", name:"Build", state:"done", workId:"work-1", agent:"Claude Code · claude-opus-5-5", agentId:"claude", startedAt:m(0), endedAt:m(6), durationMs:360000 },
        {
          id:"review", name:"Review", state:"done", workId:"work-2", isChecking:true, agent:"Codex · gpt-6.2-sol", agentId:"codex", startedAt:m(6), endedAt:m(10), durationMs:240000,
          review:{
            verdict:{ p0:1, p1:1, p2:0, p3:0 },
            findings:[
              { sev:"P0", text:"Session token leaked in log", challenger:"Security" },
              { sev:"P1", text:"Retry jitter missing", challenger:"Security" },
            ],
          },
          helpers:{
            opinions:[
              { id:"security", name:"Security" },
              { id:"ui-review", name:"UI Review" },
            ],
            skills:[],
          },
        },
        { id:"fix", name:"Fix", state:"done", workId:"work-3", fixes:"review", fixesOn:"p0p1", agent:"Claude Code · claude-opus-5-5", agentId:"claude", startedAt:m(10), endedAt:m(13), durationMs:180000 },
      ],
    },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Implement auth token rotation", files:[], pictures:[] },
      work("work-1", "done", { agent:"claude", startedAt:m(0), endedAt:m(6), out:"Implemented token rotation." }),
      { id:"ask-wf-2", kind:"ask", state:"done", workflow:{ run:1, step:"review" }, text:"Review", files:[], pictures:[] },
      work("work-2", "done", { agent:"codex", startedAt:m(6), endedAt:m(10), out:"Found 1 P0 and 1 P1." }),
      { id:"ask-wf-3", kind:"ask", state:"done", workflow:{ run:1, step:"fix" }, text:"Fix", files:[], pictures:[] },
      work("work-3", "done", { agent:"claude", startedAt:m(10), endedAt:m(13), out:"Fixed both serious findings." }),
      { id:"ask-2", kind:"ask", state:"done", text:"Check mobile spacing", files:[], pictures:[] },
      work("work-4", "done", { agent:"antigravity", startedAt:m(15), endedAt:m(17), out:"Spacing looks clean." }),
      { id:"ask-3", kind:"ask", state:"done", text:"Run challenger check on copy", files:[], pictures:[] },
      work("work-5", "done", { agent:"codex", startedAt:m(18), endedAt:m(20), out:"Drafted release copy." }),
      work("work-6", "done", { agent:"antigravity", startedAt:m(20), endedAt:m(22), challenge:{ role:"brief", work:"work-5", names:["Copy"] }, out:"Suggested tighter lead." }),
      { id:"ask-4", kind:"ask", state:"done", text:"Summarize changelog", files:[], pictures:[] },
      work("work-7", "done", { agent:"claude", startedAt:m(23), endedAt:m(25), out:"Changelog ready.", next:[{ label:"Publish notes", ask:"Publish the release notes" }] }),
    ],
  };

  const ui = paintLine(line, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working" },
    lineReviewed:() => false, isTodo:() => false, lineNeedsYou:() => false,
    orchAnswers:() => false, orchOwned:() => false, lineWorking:() => false,
    toReview:() => true, lineState:() => "done", workRunning:() => false,
  });

  // 1) Workflow Relay Baton renders zero-shift rail, proportional segments with data-wf-steps, and per-step tip spans
  const batonSegs = [...ui.document.querySelectorAll("#lt-task-ask-1 .lt-baton-rail .lt-baton-seg")];
  assert.equal(batonSegs.length, 3, "workflow Relay Baton has 3 proportional segments");
  assert.equal(batonSegs[0].dataset.wfSteps, "work-1,work-2,work-3", "Relay Baton segment passes full workflow step switcher ids");
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-1 .lt-baton-tip .lt-baton-step").length, 3, "floating handoff trail wraps each step for active spotlight");

  // 2) Multi-run direct turn (ask-3: work-5 + challenger work-6) ALSO gets a Relay Baton
  const directBatonSegs = [...ui.document.querySelectorAll("#lt-task-ask-3 .lt-baton-seg[data-echo-run]")];
  assert.equal(directBatonSegs.length, 2, "non-workflow multi-run turn renders a 2-segment Relay Baton");

  // 3) Causal Echo: hovering Baton segment highlights step row, active tip step, and checking findings
  const Evt = ui.document.defaultView?.Event || globalThis.Event;
  const fire = (el, type) => el.dispatchEvent(new Evt(type, { bubbles:true }));
  fire(batonSegs[1], "mouseover");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .wf-step-row[data-wf-step='review']").classList.contains("is-echo"), "hovering Review baton segment illuminates Review step row");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-baton-step[data-baton-step='wf:review']").classList.contains("is-active"), "hovering Review baton segment highlights Review in floating trail");
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-1 .lt-fl.is-echo-chl").length, 2, "hovering Review baton segment softly echoes its findings in violet");

  // 4) Causal Echo multi-challenger precision: UI Review (0 findings) must NOT steal Security's attributed findings
  const uiRevBtn = ui.document.querySelector("#lt-task-ask-1 .wf-h-name[data-echo-chl='ui-review']");
  const secBtn = ui.document.querySelector("#lt-task-ask-1 .wf-h-name[data-echo-chl='security']");
  assert.ok(uiRevBtn && secBtn, "both Challenger buttons render");
  fire(uiRevBtn, "mouseover");
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-1 .lt-fl.is-echo-chl").length, 0, "Challenger with 0 findings does not falsely highlight another Challenger's attributed findings");
  fire(secBtn, "mouseover");
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-1 .lt-fl.is-echo-chl").length, 2, "Security Challenger highlights its 2 findings in violet");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .wf-step-row[data-echo-fix-row='fix']").classList.contains("is-echo-fix"), "Security Challenger chains through to Fix step in green");
  assert.ok(batonSegs[1].classList.contains("is-echo-seg") && batonSegs[2].classList.contains("is-echo-seg"), "Security Challenger bidirectionally illuminates Review and Fix baton segments");

  // 5) Causal Echo: hovering a Finding illuminates Challenger (violet), Fix step (green), and baton segments
  const firstFl = ui.document.querySelector("#lt-task-ask-1 .lt-fl[data-echo-finding]");
  fire(firstFl, "mouseover");
  assert.ok(secBtn.classList.contains("is-echo-chl"), "hovering finding echoes its Challenger in violet");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .wf-step-row[data-echo-fix-row='fix']").classList.contains("is-echo-fix"), "hovering finding echoes its Fix step in green");

  // 6) Living Jump Map Relay Trace (4+ Asks): real dynamic gradient + handoff dots on relay turns only
  const mapBtns = [...ui.document.querySelectorAll("#lpMap button[data-task]")];
  assert.equal(mapBtns.length, 4, "Living Jump Map renders 4 ticks for 4-Ask Line");
  assert.ok(mapBtns[0].classList.contains("has-relay"), "workflow turn tick carries has-relay");
  assert.match(mapBtns[0].getAttribute("style") || "", /--lt-relay-grad:linear-gradient\(90deg, var\(--lt-fam-cl, var\(--lt-ac\)\), var\(--lt-fam-chl, var\(--lt-ac\)\), var\(--lt-fam-cl, var\(--lt-ac\)\)\)/, "tick gradient reflects actual turn model families");
  assert.equal(mapBtns[0].querySelectorAll(".lt-map-dot").length, 3, "workflow turn tooltip shows 3 handoff dots");
  assert.equal(mapBtns[1].classList.contains("has-relay"), false, "single-model turn tick has no relay tint");
  assert.ok(mapBtns[2].classList.contains("has-relay"), "multi-run Challenger turn tick carries has-relay");
  assert.match(mapBtns[2].getAttribute("style") || "", /var\(--lt-fam-cx, var\(--lt-ac\)\), var\(--lt-fam-chl, var\(--lt-ac\)\)/, "multi-run turn gradient reflects Codex -> Challenger");

  // 7) Next Steps render cleanly below latest Work when no active question blocks
  assert.ok(ui.document.querySelector("#lpNext .ln-nx"), "Suggested next renders cleanly below Work 7");
});

test("Inline No workflow switcher integrates into the live run header, settled direct header, and choosing state without an extra stacked row", () => {
  const startMs = Date.now() - 208_000;
  const wfOpts = {
    WF:{
      loaded:true,
      canRun:true,
      list:[{ id:"small-bug-fix", name:"Small bug fix", description:"Fix one fault." }],
      rules:{ enabled:true, showSteps:true, showHelpers:true, allowChange:true },
    },
  };

  // 1) Running direct Work with workflowNone (by agent): inline inside .ln-run-head > .ln-run-r, zero stacked .wf-strip above the run
  const liveNone = {
    id:"inline-none-live", slug:"inline-none-live", status:"working", running:true,
    workflowNone:{ workId:"work-1", by:"agent", prevWorkflowId:"" },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Summon a round table", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"antigravity", now:"Expanding the multi-step execution ecosystem...", startedAt:startMs, files:[], pictures:[] },
    ],
  };
  const uiLive = paintLine(liveNone, wfOpts);
  const liveRun = uiLive.document.querySelector("#lt-task-ask-1 .ln-run.is-live");
  assert.ok(liveRun, "live run renders");
  assert.equal(uiLive.document.querySelectorAll("#lt-task-ask-1 .wf-strip").length, 1, "exactly one .wf-strip");
  assert.ok(liveRun.querySelector(".ln-run-head .ln-run-r .wf-strip.is-inline .lt-wf-pick[data-act='wf-change-menu']"), "No workflow switcher lives inline in .ln-run-r beside the elapsed time");
  assert.equal(uiLive.document.querySelector("#lt-task-ask-1 .lt-body > .wf-strip"), null, "no extra stacked .wf-strip row above the running agent");
  assert.equal(liveRun.querySelector(".lt-wf-pick .lt-wf-pick-lbl").textContent, "No workflow");
  assert.equal(liveRun.querySelector(".lt-wf-pick").getAttribute("title"), "Use a workflow");
  assert.ok(liveRun.querySelector(".ln-run-r .ln-tm-hit[data-act='line-work'][data-step='work-1']"), "elapsed time stays clickable to open Work details");

  // 2) Running direct Work cleared by user: keeps No workflow first + Undo right beside it
  const userCleared = {
    ...liveNone, id:"inline-none-user", slug:"inline-none-user",
    workflowNone:{ workId:"work-1", by:"user", prevWorkflowId:"small-bug-fix" },
  };
  const uiCleared = paintLine(userCleared, wfOpts);
  const clearedStrip = uiCleared.document.querySelector(".ln-run-r .wf-strip.is-inline");
  assert.ok(clearedStrip, "inline strip present when cleared by user");
  assert.match(clearedStrip.textContent, /^No workflow/);
  assert.ok(clearedStrip.querySelector(".lt-wf-undo[data-act='wf-change-pick'][data-wf='small-bug-fix']"), "Undo button renders inline next to No workflow");

  // 3) Settled direct Work with workflowNone: moves control to .lt-jhead-r (never crowding .lt-jhead-l)
  const doneNone = {
    id:"inline-none-done", slug:"inline-none-done", status:"done",
    workflowNone:{ workId:"work-1", by:"agent", prevWorkflowId:"" },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Summon a round table", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"antigravity", took:"3m 28s", out:"Round table completed.", files:[], pictures:[] },
    ],
  };
  const uiDone = paintLine(doneNone, wfOpts);
  assert.equal(uiDone.document.querySelector(".lt-jhead.is-direct .lt-jhead-l .wf-strip"), null, "agent attribution side stays uncluttered");
  assert.ok(uiDone.document.querySelector(".lt-jhead.is-direct .lt-jhead-r .wf-strip.is-inline .lt-wf-pick[data-act='wf-change-menu']"), "settled direct Work keeps No workflow switcher aligned on the right");

  // 4) Single stopped direct Work with workflowNone: renders exactly once inside .lt-jhead-r (no duplicate strip)
  const stoppedNone = {
    id:"inline-none-stop", slug:"inline-none-stop", status:"stopped",
    workflowNone:{ workId:"work-1", by:"agent", prevWorkflowId:"" },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Summon a round table", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"error", stopWhy:"limit", agent:"antigravity", out:"Partial output.", files:[], pictures:[] },
    ],
  };
  const uiStop = paintLine(stoppedNone, wfOpts);
  assert.equal(uiStop.document.querySelectorAll("#lt-task-ask-1 .wf-strip").length, 1, "stopped direct Work never duplicates the No workflow switcher");
  assert.ok(uiStop.document.querySelector(".lt-jhead.is-direct .lt-jhead-r .wf-strip.is-inline"), "stopped direct Work shows switcher in .lt-jhead-r");

  // 5) Choosing a workflow integrates Change inside .ln-run-r instead of floating under the Ask bubble
  const choosingLine = {
    id:"inline-choosing", slug:"inline-choosing", status:"working", running:true,
    workflowChoosing:{ workId:"work-1", reader:"antigravity" },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Fix bug", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"antigravity", now:"Reading request…", startedAt:startMs, files:[], pictures:[] },
    ],
  };
  const uiChoosing = paintLine(choosingLine, wfOpts);
  assert.equal(uiChoosing.document.querySelector(".ln-you .wf-strip"), null, "Change no longer floats orphaned under the Ask bubble");
  assert.ok(uiChoosing.document.querySelector(".ln-run.is-live .ln-run-r .wf-strip.is-inline .lt-wf-pick[data-act='wf-change-menu']"), "Choosing state places Change inline on the live run row");
});

test("Sub-Lines stay open by default (with rationale, filters, and Gantt bars) and render a Relay Baton separator with bidirectional Causal Echo", () => {
  const t0 = Date.parse("2026-12-11T08:00:00Z"), m = n => t0 + n * 60000;
  const work = (id, state, extra = {}) => ({ id, kind:"work", state, agent:"claude", out:"", pictures:[], files:[], ...extra });
  const line = {
    id:"rt-parent", slug:"rt-parent", title:"Renaming Lines Roundtable", status:"done", orchestratorRef:"PE-2040",
    route:"split", routeWhy:"Running four distinct models in parallel delivers stronger cross-examined recommendations faster.",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Run a round table on renaming Lines", files:[], pictures:[] },
      work("work-1", "done", { agent:"antigravity", took:"14 min", startedAt:m(0), endedAt:m(14), out:"Unanimous roundtable verdict (5/5): rename Line to Task." }),
    ],
  };
  const subs = [
    {
      id:"rt-1", slug:"rt-1", title:"Roundtable R1: Brand & Naming Architecture", status:"done", orchestratorWork:"work-1",
      stations:[
        work("rt1-w1", "done", { agent:"claude", startedAt:m(0), endedAt:m(1), out:"Initial memo." }),
        work("rt1-w2", "done", { agent:"claude", startedAt:m(1), endedAt:m(2), took:"2 min", out:"I'm switching my vote from Job to Task." }),
      ],
    },
    {
      id:"rt-2", slug:"rt-2", title:"Roundtable R1: Skeptic & Vocabulary Stress-Test", status:"done", orchestratorWork:"work-1",
      stations:[
        work("rt2-w1", "done", { agent:"antigravity", startedAt:m(0), endedAt:m(1), out:"Stress-test pass 1." }),
        work("rt2-w2", "done", { agent:"antigravity", startedAt:m(1), endedAt:m(2), took:"2 min", out:"Task holds up cleanly." }),
      ],
    },
    {
      id:"rt-3", slug:"rt-3", title:"Roundtable R1: Workflow Mental Model & Market Fit", status:"done", orchestratorWork:"work-1",
      stations:[
        work("rt3-w1", "done", { agent:"codex", startedAt:m(0), endedAt:m(1), took:"1 min", out:"Vote for PenEcho as the product and Task as the container." }),
      ],
    },
    {
      id:"rt-4", slug:"rt-4", title:"Roundtable R1: Everyday User & Bilingual Fit", status:"done", orchestratorWork:"work-1",
      stations:[
        work("rt4-w1", "done", { agent:"claude", startedAt:m(0), endedAt:m(1), took:"1 min", out:"Bilingual fit favors Task / 任务." }),
      ],
    },
  ];
  const ui = paintLine(line, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed" },
    subLinesOf:() => subs,
    lineReviewed:() => true, isTodo:() => false, lineNeedsYou:() => false,
    orchAnswers:() => false, orchOwned:() => false, lineWorking:() => false,
    toReview:() => false, lineState:() => "done", workRunning:() => false,
  });

  // 1) Sub-Lines render open by default (no click needed), including rationale, filters, Gantt bars, and all 4 rows
  const subRoot = ui.document.querySelector("#lt-task-ask-1 .ln-subs.subl.is-open");
  assert.ok(subRoot, "4 settled Sub-Lines render open by default without clicking Steps or Expand outcomes");
  assert.ok(subRoot.querySelector(".subl-why"), "split rationale is open by default");
  assert.ok(subRoot.querySelector(".subl-filters"), "inline filter strip is visible for 4 Sub-Lines");
  assert.equal(subRoot.querySelectorAll("[data-sub-line]").length, 4, "all 4 Sub-Line rows render immediately");
  assert.equal(subRoot.querySelectorAll(".lt-gr-b").length, 4, "all 4 Sub-Line Gantt bars render immediately");
  assert.equal(subRoot.querySelector("[data-act='lt-subs']")?.getAttribute("aria-expanded"), "true");

  // 2) Relay Baton separator renders above the final Result with 4 collapsed Sub-Line segments + 1 Synthesis segment
  const res = ui.document.querySelector("#lt-task-ask-1 .lt-res.has-baton");
  assert.ok(res, "Result below Sub-Lines gets a Relay Baton separator (.has-baton)");
  const segs = [...res.querySelectorAll(".lt-baton .lt-baton-seg")];
  assert.equal(segs.length, 5, "Relay Baton collapses same-agent rounds per Sub-Line into 4 Sub-Line segments + 1 Synthesis segment");
  assert.deepEqual(
    segs.map(el => el.dataset.echoSub || el.dataset.echoKind),
    ["rt-1", "rt-2", "rt-3", "rt-4", "synth"],
    "Relay Baton segments map 1-to-1 to the 4 Sub-Lines plus parent Synthesis"
  );
  assert.equal(segs[0].dataset.act, "open-line", "clicking a Sub-Line baton segment opens that Sub-Line");
  assert.equal(segs[0].dataset.line, "rt-1");
  assert.match(segs[0].getAttribute("title") || "", /^Subtask 1 · /);
  assert.equal(segs[0].dataset.fromParent, "rt-parent");
  assert.equal(segs[4].dataset.act, "line-work", "clicking the Synthesis baton segment opens the parent Work in Node Detail");
  assert.equal(segs[4].dataset.step, "work-1");
  assert.match(res.querySelector(".lt-baton-tip")?.textContent || "", /Claude Code \(2m 00s\).*Antigravity \(2m 00s\).*Codex \(1m 00s\).*→ Antigravity · Synthesis/);

  // 3) Bidirectional Causal Echo between Sub-Line rows, Synthesis header, and Relay Baton segments
  const Evt = ui.document.defaultView?.Event || globalThis.Event;
  const fire = (el, type) => el.dispatchEvent(new Evt(type, { bubbles:true }));
  fire(segs[2], "mouseover");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 [data-sub-line='rt-3']").classList.contains("is-echo"), "hovering Sub-Line baton segment echoes its Sub-Line row");
  assert.ok(res.querySelector(".lt-baton-step[data-baton-step='sub:rt-3']").classList.contains("is-active"), "hovering Sub-Line baton segment highlights its step in the floating trail");

  fire(ui.document.querySelector("#lt-task-ask-1 [data-sub-line='rt-1'] .subl-hit"), "mouseover");
  assert.ok(segs[0].classList.contains("is-echo-seg"), "hovering Sub-Line row bidirectionally highlights its baton segment");
  assert.ok(res.querySelector(".lt-baton").classList.contains("is-baton-hi"), "hovering Sub-Line row elevates the Relay Baton track");

  fire(segs[4], "mouseover");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-jhead.is-direct").classList.contains("is-echo"), "hovering Synthesis baton segment echoes parent agent header");

  // 4) Collapsing Sub-Lines keeps the Relay Baton separator and echoes the compact settled link
  ui.ACT["lt-subs"](subRoot.querySelector("[data-act='lt-subs']"));
  const foldedBatonSeg = ui.document.querySelector("#lt-task-ask-1 .lt-baton-seg[data-echo-sub='rt-2']");
  assert.ok(foldedBatonSeg, "Relay Baton stays rendered when Sub-Lines are collapsed");
  fire(foldedBatonSeg, "mouseover");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .subl-settled-lk[data-line='rt-2']").classList.contains("is-echo"), "hovering baton echoes the matching link in collapsed Sub-Lines strip");

  // 5) Single-step workflow auto step with quota-switched Sub-Line preserves cross-model handoff segments
  const wfLine = {
    id:"wf-auto-baton", slug:"wf-auto-baton", title:"Auto step baton", status:"done", orchestratorRef:"PE-2041",
    workflow:{
      id:"large-feature", name:"Large feature", state:"done", run:1, step1WorkId:"work-1", resultStepId:"work-1",
      steps:[{ id:"build", name:"Build", state:"done", workId:"work-1", type:"auto", agent:"Claude Code", agentId:"claude", startedAt:m(0), endedAt:m(10) }],
    },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Build auth and UI", files:[], pictures:[] },
      work("work-1", "done", { startedAt:m(0), endedAt:m(10), out:"Both tracks finished." }),
    ],
  };
  const wfSubs = [
    {
      id:"s1", slug:"s1", title:"Auth migration", status:"done", orchestratorWork:"work-1",
      stations:[
        work("s1-w1", "off", { off:"stopped", stopWhy:"limit", agent:"claude", startedAt:m(0), endedAt:m(3) }),
        work("s1-w2", "done", { agent:"codex", startedAt:m(3), endedAt:m(9), out:"Migrated token tables." }),
      ],
    },
    {
      id:"s2", slug:"s2", title:"Frontend state", status:"done", orchestratorWork:"work-1",
      stations:[work("s2-w1", "done", { agent:"antigravity", startedAt:m(0), endedAt:m(6), out:"Wired session hooks." })],
    },
  ];
  const wfUi = paintLine(wfLine, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed" },
    subLinesOf:() => wfSubs,
    lineReviewed:() => true, isTodo:() => false, lineNeedsYou:() => false,
    orchAnswers:() => false, orchOwned:() => false, lineWorking:() => false,
    toReview:() => false, lineState:() => "done", workRunning:() => false,
  });
  const wfSegs = [...wfUi.document.querySelectorAll("#lt-task-ask-1 .lt-res.has-baton .lt-baton-seg")];
  assert.equal(wfSegs.length, 4, "quota-switched Sub-Line preserves Claude -> Codex segments alongside Antigravity and Synthesis");
  assert.deepEqual(
    wfSegs.map(el => [...el.classList].find(c => c.startsWith("is-"))),
    ["is-cl", "is-cx", "is-ag", "is-cl"],
    "segment colors reflect Claude -> Codex handoff, Antigravity, and Claude synthesis"
  );
  const WfEvt = wfUi.document.defaultView?.Event || globalThis.Event;
  wfUi.document.querySelector("#lt-task-ask-1 [data-sub-line='s1'] .subl-hit").dispatchEvent(new WfEvt("mouseover", { bubbles:true }));
  assert.ok(wfSegs[0].classList.contains("is-echo-seg") && wfSegs[1].classList.contains("is-echo-seg"), "hovering quota-switched Sub-Line illuminates both its Claude and Codex baton segments");
});

test("preview occupancy: every preview image container on the Line Detail page reserves fixed or aspect-ratio layout space before images load", () => {
  const css = lineCss();
  const linesCss = require("../helpers/source.js").source("apps/web/lines/lines.css");
  assert.match(css, /\.lt-page-stage \{[^}]*width: 100%;[^}]*aspect-ratio: 16 \/ 10;/, "Work output preview stage reserves explicit 100% width and 16:10 height");
  assert.match(css, /\.lt-feed \.t-pics\.is-draft-tiles \.t-pic \.pic-preview \{[^}]*position: relative;[^}]*aspect-ratio: 16 \/ 10;/, "unsent draft preview tile reserves 16:10 box with positioning context");
  assert.match(css, /\.lt-feed \.t-pics\.is-draft-tiles \.t-pic \.pic-preview img \{[^}]*position: absolute;[^}]*inset: 0;[^}]*width: 100%;[^}]*height: 100%;/, "unsent draft tile image fills reserved box without changing intrinsic height");
  assert.match(css, /\.pic-preview img \{[^}]*position: absolute;[^}]*inset: 0;[^}]*width: 100%;[^}]*height: 100%;/, "shared .pic-preview image fills its reserved container absolutely");
  assert.match(css, /\.result-pic \.pic-preview \{[^}]*aspect-ratio: 16 \/ 10;[^}]*max-height: 420px;/, "Work panel .result-pic reserves 16:10 space before load");
  assert.match(css, /\.lp-panel\.is-popped \.result-pic \.pic-preview \{[^}]*max-height: 560px;/, "popped Work panel .result-pic caps reserved preview container at 560px");
  assert.match(css, /#linePage \.md-fig > img,\s*#linePage \.md-fig \.fig-img img \{[^}]*width: 100%;[^}]*aspect-ratio: 16 \/ 10;[^}]*max-height: 420px;[^}]*object-fit: contain;/, "Markdown figures on Line Detail reserve 16:10 preview occupancy");
  assert.match(linesCss, /\.at-pictures a \{[^}]*position: relative;[^}]*width: min\(100%, 320px\);[^}]*aspect-ratio: 16 \/ 10;/, "activity picture links reserve 16:10 occupancy");
  assert.match(linesCss, /\.at-pictures img \{[^}]*position: absolute;[^}]*inset: 0;[^}]*width: 100%;[^}]*height: 100%;/, "activity pictures fill their reserved box without layout shift");
});

test("submitting a new request on a Line auto-scrolls to the bottom so the entire request and its actions are visible, and tracks growth until user scrolls", () => {
  const line = {
    id:"submit-scroll", slug:"submit-scroll", title:"Submit scroll", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Earlier request", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", out:"Done.", pictures:[], files:[] },
      { id:"ask-2", kind:"ask", state:"todo", unsent:true, via:"Not sent", canFinishUnsent:true, text:"New submitted draft", files:[], pictures:[] },
    ],
  };
  const { document, context } = loadLineUi({ line });
  document.querySelector("#view").innerHTML = '<div id="lpScroll"><div id="lpTasks"><div class="lt-groups"><article class="lt-row" id="lt-task-ask-1"></article><article class="lt-row" id="lt-task-ask-2"></article></div></div><div id="lpThread" hidden></div><div class="lp-dock"></div></div>';
  const box = document.querySelector("#lpScroll");
  let height = 2200, viewport = 800, resize;
  Object.defineProperties(box, { scrollHeight:{ get:() => height }, clientHeight:{ get:() => viewport } });
  box.scrollTop = 900;
  context.ResizeObserver = class {
    constructor(fn) { resize = fn; }
    observe() {}
    disconnect() {}
  };

  // Unsent draft reveal scrolls all the way to bottom (not stopping short of padding/actions).
  context.scrollToItem("ask-2", { revealDraft:true });
  assert.equal(box.scrollTop, 1400, "unsent draft submit pins scrollTop all the way to bottom");

  // Height grows after content-visibility resolution or attachment/settle update -> stays pinned at bottom.
  height = 2480;
  resize();
  assert.equal(box.scrollTop, 1680, "stays pinned at bottom when newly submitted row expands");

  // User scrolling releases the hold.
  box.scrollTop = 600;
  box.dispatchEvent(new context.window.Event("scroll"));
  height = 2600;
  resize();
  assert.equal(box.scrollTop, 600, "user scroll releases bottom hold");

  // Sent request / Note submit (toBottom:true, revealDraft:false) also scrolls straight to bottom.
  context.scrollToItem("ask-2", { revealDraft:false, toBottom:true });
  assert.equal(box.scrollTop, 1800, "sent request submit with toBottom:true scrolls all the way to bottom");
  context.stopLineBottom();

  // Verify composer.js passes toBottom:true on showAtOnce and sets orchestrate before initial paint.
  const composerSrc = require("../helpers/source.js").source("apps/web/lines/composer.js");
  assert.match(composerSrc, /scrollToItem\(station\.id,\s*\{\s*revealDraft:station\.unsent,\s*toBottom:true\s*\}\)/, "showAtOnce asks scrollToItem to scroll to bottom for every submitted station");
  assert.match(composerSrc, /showAtOnce\(p,\s*\{[^}]*orchestrate:true[^}]*\}\)/, "orchestrateOnLine passes orchestrate:true into showAtOnce so Autopilot actions paint on frame 0");
});

test("Task / Subtask / Run UI copy and DOM hook invariants in line.js", () => {
  const sub = { id:"sub-1", slug:"sub-1", title:"Child work", status:"done", stations:[{ id:"w1", kind:"work", label:"Work 1", state:"done", reviewed:false, agent:"claude", out:"Done." }] };
  const work = { id:"work-1", kind:"work", label:"Work 1", state:"active", stopOne:true, agent:"claude", detail:"works/demo/work-1.md", out:"In progress" };
  const line = {
    id:"demo", slug:"demo", title:"Demo task", status:"done", orchestratorRef:"PE-1",
    topicPath:"lines/demo.md", topicAbsolutePath:"/docs/lines/demo.md",
    stations:[{ id:"ask-1", kind:"ask", state:"done", text:"Do it" }, work],
  };
  const ui = loadLineUi({ line });
  ui.proj.docsPath = "/docs";
  Object.assign(ui.context, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working" },
    subLinesOf:() => [sub],
    lineWorking:() => false,
    canMarkReviewed:() => true,
    lineNeedsYou:() => false,
    orchAnswers:() => false,
    orchOwned:() => false,
    isTodo:() => false,
    lineState:() => "done",
    lineReviewed:() => false,
    workRunning:() => false,
  });

  // 1. panelTabsHTML keeps tab key/ID/controls 'sublines' while rendering 'Subtasks', 'This Run', and 'Back to Subtasks'.
  const noWfTabs = ui.context.panelTabsHTML(line, work, null, {}, "result");
  assert.match(noWfTabs, /aria-label="This Run"/);
  const subTabs = ui.context.panelTabsHTML(line, work, { hasSubLines:true, subLines:[sub], helpers:{ opinions:[], skills:[] } }, { from:"sub:sub-1", fromTab:"sublines" }, "result");
  assert.match(subTabs, /aria-label="This step"/);
  assert.match(subTabs, /id="lppHTab-sublines"[^>]*data-tab="sublines"[^>]*aria-controls="lppPane-sublines"[^>]*>Subtasks<small>1<\/small>/);
  assert.match(subTabs, /Back to Subtasks/);

  // 2. wfSublinesPaneHTML renders 'Open Subtask'.
  const subPane = ui.context.wfSublinesPaneHTML(ui.proj, line, work, { subLines:[sub] }, {});
  assert.match(subPane, />Open Subtask<\/button>/);

  // 3. Stop button, file refs, removedWord fallback, and sign-off Subtask count.
  assert.match(vm.runInContext("workStopButton", ui.context)(line, work), /data-act="work-stop"[^>]*title="Stop this Run"[^>]*aria-label="Stop Run 1"/);
  assert.equal(ui.context.workPlace(line, work).refs, "Run file: /docs/works/demo/work-1.md\nTask file: /docs/lines/demo.md");
  assert.equal(vm.runInContext("removedWord('work')", ui.context), "Run");

  const doneLine = { ...line, stations:[line.stations[0], { ...work, state:"done", reviewed:false }] };
  const signoffHtml = ui.context.lineReviewAllHTML(ui.proj, doneLine);
  assert.match(signoffHtml, /class="lt-btn-split"/);
  assert.match(signoffHtml, /data-act="review-tree-menu"[^>]*title="With 1 Subtask"/);
  assert.doesNotMatch(signoffHtml, /class="lt-btn-sec"/);
  assert.doesNotMatch(signoffHtml, /data-act="save-as-routine"/);
});

test("unstarted Line with todo Work is not marked queued, while todo Work behind an active Work is queued", () => {
  const unstarted = {
    id:"not-started-line",
    slug:"not-started-line",
    title:"Unstarted task",
    status:"not-started",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Do something" },
      { id:"work-1", kind:"work", label:"Work 1", state:"todo", agent:"antigravity", pictures:[] },
    ],
  };
  const ui = loadLineUi({ line:unstarted });
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, unstarted);
  const openHtml = ui.document.querySelector("#view").innerHTML;
  const model = vm.runInContext("lineStepsModel", ui.context)(ui.proj, unstarted);
  const task = model.tasks[0];
  const foldedHtml = ui.context.lineTaskCardHTML(ui.proj, unstarted, task, false, { latest:true });

  assert.equal(task.queued, false, "unstarted Line task must not be marked queued");
  assert.doesNotMatch(openHtml, /Starts when the active Run has saved its result/);
  assert.doesNotMatch(openHtml, /data-act="start-queued"/);
  assert.doesNotMatch(openHtml, /data-act="unqueue-work"/);
  assert.doesNotMatch(foldedHtml, /Starts when the active Run has saved its result/);

  // Contrast: a todo Work waiting behind an actively running Work on the same Line IS queued.
  const queuedLine = {
    id:"queued-line",
    slug:"queued-line",
    title:"Running task with queued follow-up",
    status:"working",
    running:true,
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"First ask" },
      { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", pictures:[] },
      { id:"ask-2", kind:"ask", state:"done", text:"Second ask" },
      { id:"work-2", kind:"work", label:"Work 2", state:"todo", agent:"antigravity", pictures:[] },
    ],
  };
  const ui2 = loadLineUi({ line:queuedLine });
  ui2.document.querySelector("#view").innerHTML = ui2.context.lineHTML(ui2.proj, ui2.S.route);
  ui2.context.paintLineLifecycle(ui2.proj, queuedLine);
  const openHtml2 = ui2.document.querySelector("#view").innerHTML;
  const model2 = vm.runInContext("lineStepsModel", ui2.context)(ui2.proj, queuedLine);
  assert.equal(model2.tasks[0].queued, false);
  assert.equal(model2.tasks[1].queued, true, "todo Work behind an active Work must be marked queued");
  assert.match(openHtml2, /Starts when the active Run has saved its result/);
  assert.match(openHtml2, /data-act="start-queued"/);
  assert.match(openHtml2, /data-act="unqueue-work"/);
});

test("Line Detail initial load avoids post-paint expansion: server sends fullOut for open lines, non-small projects wait for full=<slug> before painting, loadTaskDocs skips them, and #lpTasks rows avoid 120px content-visibility placeholders", () => {
  const { createProjectLines } = require("../../modules/lines/http.js");
  const F = require("../../modules/projects/format.js");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-line-load-jump-"));
  try {
    const api = createProjectLines({
      directory:path.join(temp, "state"),
      agents:{ available:() => [], describe:() => [], nameOf:id => id, desktop:() => null, terminal:() => "" },
      serviceOptions:{ autoWatch:false, memory:{ home:path.join(temp, "home"), env:{} } },
      isThisComputer:() => true, authorizeRead:() => null, authorizeWrite:() => null,
      readJson:async () => ({}), send:() => {},
    });
    const svc = api.service;
    const docsPath = path.join(temp, "docs");
    const p = svc.store.create({ name:"Load jump test", docsPath });
    const slug = "no-jump-line";
    const fullResult = "First paragraph of the full result.\n\nSecond paragraph with details that would otherwise expand after async /doc load.\n\nNot checked: Safari.";
    const work = F.closeStep({ ...F.workStep({ who:"claude" }), id:"work-1" }, { slug, took:"1 min", summary:"Short summary." });
    svc.writeDoc(p, slug, F.initialLine({ title:"No jump", status:"done", who:"@claude", steps:[F.askStep({ words:"Check load jump" }), work] }));
    svc.store.writeText(p, F.detailPath(slug, "work-1"), F.setResult(F.initialDetail({ slug, title:"No jump", label:"Work 1", who:"claude", started:"", now:"" }), fullResult));
    // Pad past SMALL.files (600) so isSentWhole(state) is false, exercising the non-small project path.
    const padDir = path.join(docsPath, "files", "pad");
    fs.mkdirSync(padDir, { recursive:true });
    for (let i = 0; i < 610; i++) fs.writeFileSync(path.join(padDir, `f-${String(i).padStart(3, "0")}.txt`), "pad\n");
    svc.sync(p);

    // Home's light state (without full=<slug>) sends non-quiet lines without l.light and without fullOut.
    const homeLight = svc.stateFor(p, "light");
    assert.deepEqual(homeLight.full, [], "non-small project Home light state is not sent whole");
    const homeLine = [...homeLight.lines, ...homeLight.landed, ...homeLight.backlog].find(l => l.id === slug || l.slug === slug);
    assert.ok(homeLine && !homeLine.light, "non-quiet line arrives on Home without l.light");
    assert.equal(homeLine.stations.find(s => s.id === "work-1").fullOut, undefined, "Home light state omits fullOut until the line is requested in full");

    // Client lacks() must still treat an unopened non-quiet line in a partial light project as missing full state,
    // while never blocking an optimistic saving-... line.
    const stateCtx = vm.createContext({
      EMBED:null, HOSTED:false, console, setTimeout, clearTimeout, URLSearchParams, addEventListener:() => {},
      isSaving:id => String(id || "").startsWith("saving-"),
    });
    vm.runInContext(require("../helpers/source.js").source("packages/shared/line-status.js"), stateCtx, { filename:"line-status.js" });
    vm.runInContext(require("../helpers/source.js").source("apps/web/lines/state.js"), stateCtx, { filename:"state.js" });
    const homeProj = { id:p.id, partial:"light", everyLine:false, openLines:[], parts:[], lines:[homeLine, { id:"saving-1-1", slug:"saving-1-1", stations:[] }], landed:[], backlog:[] };
    const route = vm.runInContext("routeNeeds", stateCtx)({ view:"line", line:slug });
    const missingOnHome = vm.runInContext("lacks", stateCtx)(homeProj, route);
    assert.deepEqual(Array.from(missingOnHome?.lines || []), [slug], "lacks() requests full=<slug> before first open of a non-quiet line on a non-small project");
    assert.equal(vm.runInContext("lacks", stateCtx)(homeProj, { lines:["saving-1-1"] }), null, "lacks() does not block optimistic saving-... lines");

    // Once full=<slug> arrives, server attaches fullOut and marks slug in full (client openLines).
    const shaped = svc.stateFor(p, "light", { full:slug });
    assert.ok(Array.isArray(shaped.full) && shaped.full.includes(slug), "non-small project full=<slug> response lists the opened line in full");
    const line = [...shaped.lines, ...shaped.landed, ...shaped.backlog].find(l => l.id === slug || l.slug === slug);
    assert.ok(line, "opened line is present in light state");
    const st = line.stations.find(s => s.id === "work-1");
    assert.equal(st.fullOut, fullResult, "server attaches fullOut from work detail file for opened line");

    const openedProj = { ...homeProj, openLines:[slug], lines:[line] };
    assert.equal(vm.runInContext("lacks", stateCtx)(openedProj, route), null, "lacks() clears once full=<slug> is in openLines");

    // Client loadTaskDocs must not re-fetch /doc when fullOut is already provided by state.
    let docCalls = 0;
    const ui = loadLineUi({ line });
    ui.context.loadDoc = async () => { docCalls++; return { workResult:fullResult }; };
    const model = vm.runInContext("lineStepsModel", ui.context)(ui.proj, line);
    ui.context.loadTaskDocs(ui.proj, line, model.tasks);
    assert.equal(docCalls, 0, "loadTaskDocs skips stations that already carry fullOut");

    // CSS must not put #lpTasks > .lt-groups > .lt-row under 120px content-visibility placeholders.
    const css = lineCss();
    assert.doesNotMatch(css, /#lpTasks\s*>\s*\.lt-groups\s*>\s*\.lt-row[^{]*\{[^}]*content-visibility:\s*auto/s, "#lpTasks rows must not use content-visibility: auto placeholders");
  } finally {
    fs.rmSync(temp, { recursive:true, force:true });
  }
});

test("Run panel slides canvas card shows Download PPT beside Edit on canvas and keeps styles across busy sync", () => {
  const slidesPic = { path:"files/deck/slides.png", title:"Client presentation" };
  const diagramPic = { path:"files/deck/diagram.png", title:"Architecture" };
  const plainPic = { path:"files/deck/photo.png", title:"Screenshot" };
  const work = {
    id:"work-1", kind:"work", state:"done", agent:"claude", label:"Run 1",
    pictures:[slidesPic, diagramPic, plainPic],
    out:"Redesigned the deck.",
  };
  const line = {
    id:"deck-line", slug:"deck-line", title:"Deck", topicPath:"lines/deck-line.md",
    status:"done", stations:[{ id:"ask-1", kind:"ask", text:"Make slides" }, work],
  };
  const files = [
    { path:slidesPic.path, kind:"picture" },
    { path:diagramPic.path, kind:"picture" },
    { path:plainPic.path, kind:"picture" },
  ];
  const pictures = [
    { source:"files/deck/slides.penecho.json", path:slidesPic.path, title:slidesPic.title, slides:18 },
    { source:"files/deck/diagram.penecho.json", path:diagramPic.path, title:diagramPic.title, slides:0 },
  ];
  const ui = loadLineUi({ line, files, pictures });
  // Load real ppt.js so pptDownloadButton and syncPptButtons run the production implementation.
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/ppt.js"), ui.context, { filename:"ppt.js" });
  ui.context.sayHTML = s => `<p>${s}</p>`;
  ui.context.withoutShownPictures = (_p, _s, _pics, text) => text;
  ui.context.resultParts = () => ({ pics:[slidesPic, diagramPic, plainPic], text:"Redesigned the deck.", stopped:"", links:[] });
  ui.context.panelStatusCardOn = () => false;
  ui.context.topicChooserHTML = () => "";
  ui.context.orchRateCardHTML = () => "";
  ui.context.queuedCardHTML = () => "";

  const html = ui.context.resultHTML(ui.proj, line, work, null);
  const host = ui.document.createElement("div");
  host.innerHTML = html;
  ui.document.body.appendChild(host);

  const cards = [...host.querySelectorAll(".result-pic")];
  assert.equal(cards.length, 3);

  // Slides canvas: Edit on canvas + Download PPT together in .result-pic-acts.
  const slidesActs = cards[0].querySelector(".result-pic-acts");
  assert.ok(slidesActs, "slides canvas wraps its actions in .result-pic-acts");
  assert.ok(slidesActs.querySelector('[data-act="open-canvas"][data-canvas="files/deck/slides.penecho.json"]'), "slides card keeps Edit on canvas");
  const pptBtn = slidesActs.querySelector('.ppt-download[data-act="ppt-download"][data-canvas="files/deck/slides.penecho.json"]');
  assert.ok(pptBtn, "slides card shows Download PPT button");
  assert.equal(pptBtn.getAttribute("title"), "18 slides");
  assert.match(pptBtn.textContent, /Download PPT/);
  assert.ok(pptBtn.classList.contains("line-pic-edit") && pptBtn.classList.contains("line-ppt-download"), "Download PPT button carries card action classes");

  // Busy state sync preserves classes and toggles label/disabled.
  vm.runInContext('PPT_BUSY.add("files/deck/slides.penecho.json"); syncPptButtons("files/deck/slides.penecho.json");', ui.context);
  const busyBtn = cards[0].querySelector(".ppt-download");
  assert.ok(busyBtn && busyBtn.disabled && busyBtn.getAttribute("aria-busy") === "true", "syncPptButtons marks button busy");
  assert.match(busyBtn.textContent, /Making PPT/);
  assert.ok(busyBtn.classList.contains("line-pic-edit") && busyBtn.classList.contains("line-ppt-download"), "syncPptButtons preserves action classes");
  vm.runInContext('PPT_BUSY.delete("files/deck/slides.penecho.json"); syncPptButtons("files/deck/slides.penecho.json");', ui.context);
  const idleBtn = cards[0].querySelector(".ppt-download");
  assert.ok(idleBtn && !idleBtn.disabled && /Download PPT/.test(idleBtn.textContent), "syncPptButtons restores Download PPT when done");

  // Non-slides canvas: Edit on canvas only, no Download PPT and no wrapper.
  assert.ok(cards[1].querySelector('[data-act="open-canvas"][data-canvas="files/deck/diagram.penecho.json"]'));
  assert.equal(cards[1].querySelector(".ppt-download"), null, "non-slides canvas does not show Download PPT");
  assert.equal(cards[1].querySelector(".result-pic-acts"), null, "single-action card stays unwrapped");

  // Plain picture without Canvas: neither button.
  assert.equal(cards[2].querySelector('[data-act="open-canvas"]'), null);
  assert.equal(cards[2].querySelector(".ppt-download"), null);
});

test("slides workflow fix-findings step keeps its updated PPT Canvas output on the conversation detail page without duplicating line pictures", () => {
  const { store, project, service, cleanup } = makeTempProject();
  try {
    const slug = "ppt-wf";
    const t1 = new Date("2026-12-11T15:12:00.000Z");
    const t1Late = new Date("2026-12-11T15:43:25.000Z"); // 35s before Work 2 starts
    const t2 = new Date("2026-12-11T15:44:00.000Z");
    const t3 = new Date("2026-12-11T15:52:00.000Z");
    const t3Edit = new Date("2026-12-11T16:20:00.000Z");
    const t4 = new Date("2026-12-11T16:30:00.000Z");

    const writeDoc = (rel, content, mtime) => {
      const full = path.join(project.docsPath, rel);
      fs.mkdirSync(path.dirname(full), { recursive:true });
      fs.writeFileSync(full, content);
      if (mtime) fs.utimesSync(full, mtime, mtime);
    };

    writeDoc(`files/${slug}/source.pptx`, "pptx-bytes", t1);
    writeDoc(`files/${slug}/deck.penecho.json`, JSON.stringify({ id:"deck-1", name:"Client Deck", widgets:[] }), t3Edit);
    writeDoc(`files/${slug}/deck.png`, "png-bytes", t3Edit);
    writeDoc(`files/${slug}/deck-early.penecho.json`, JSON.stringify({ id:"deck-2", name:"Early Deck", widgets:[] }), t1Late);
    writeDoc(`files/${slug}/deck-early.png`, "png-bytes", t1Late);
    writeDoc(`files/${slug}/shot.png`, "png-bytes", t1Late);
    writeDoc(`files/${slug}/notes.md`, "# Speaker notes", t3Edit);

    writeDoc(`lines/${slug}.md`, [
      "---",
      "id: PE-2092",
      "status: done",
      "workflow: slides@1.0.0",
      "workflow run: 1",
      "workflow state: done",
      "who: \"@antigravity\"",
      "---",
      "",
      "# Redesign Deck",
      "",
      "## Ask · 2026-12-11 15:12",
      "",
      "make this ppt looks better",
      "",
      `[source.pptx](../files/${slug}/source.pptx)`,
      "",
      "## [x] Work 1 · @antigravity · 32 min",
      "",
      "Created the redesigned 18-slide deck.",
      "",
      `![Client Deck](../files/${slug}/deck.png)`,
      `![Early Deck](../files/${slug}/deck-early.png)`,
      `![Preview Shot](../files/${slug}/shot.png)`,
      "",
      `[Details](../works/${slug}/work-1.md)`,
      "",
      "## Ask · 2026-12-11 15:44 · Workflow",
      "",
      "Workflow \"Slides\": Check.",
      "",
      "<!-- penecho-workflow: run=\"1\" step=\"review\" -->",
      "",
      "## [x] Work 2 · @claude · 8 min",
      "",
      "Found 6 P1 findings.",
      "",
      `[Details](../works/${slug}/work-2.md)`,
      "",
      "## Ask · 2026-12-11 15:52 · Workflow",
      "",
      "Workflow \"Slides\": Fix what the check found.",
      "",
      "<!-- penecho-workflow: run=\"1\" step=\"fix-findings\" -->",
      "",
      "## [x] Work 3 · @antigravity · 28 min",
      "",
      `Updated the 18-slide presentation ([Client Deck (Canvas deck)](../../files/${slug}/deck.penecho.json)) and [Speaker Notes](../../files/${slug}/notes.md).`,
      "",
      `[Details](../works/${slug}/work-3.md)`,
      "",
      "## Ask · 2026-12-11 16:30",
      "",
      "Summarize the deck.",
      "",
      "## [x] Work 4 · @antigravity · 1 min",
      "",
      `Reviewed [Client Deck](../../files/${slug}/deck.penecho.json) without modifying it.`,
      "",
      `[Details](../works/${slug}/work-4.md)`,
      "",
    ].join("\n"));

    writeDoc(`works/${slug}/work-1.md`, [
      "---",
      `line: ../../lines/${slug}.md`,
      "step: Work 1",
      `started at: ${t1.toISOString()}`,
      "ended at: 2026-12-11T15:44:00.000Z",
      "workflow run: 1",
      "---",
      "## Result",
      "<!-- result: the agent's last message -->",
      `Built [Client Deck](../../files/${slug}/deck.penecho.json).`,
      "<!-- /result -->",
    ].join("\n"));

    writeDoc(`works/${slug}/work-2.md`, [
      "---",
      `line: ../../lines/${slug}.md`,
      "step: Work 2",
      `started at: ${t2.toISOString()}`,
      "ended at: 2026-12-11T15:52:00.000Z",
      "workflow run: 1",
      "workflow step: review",
      "review: P0=0 P1=6 P2=0 P3=0",
      "---",
      "## Result",
      "<!-- result: the agent's last message -->",
      `Checked [Client Deck](../../files/${slug}/deck.penecho.json), [Early Deck](../../files/${slug}/deck-early.penecho.json), and [Preview Shot](../../files/${slug}/shot.png).`,
      "<!-- /result -->",
    ].join("\n"));

    writeDoc(`works/${slug}/work-3.md`, [
      "---",
      `line: ../../lines/${slug}.md`,
      "step: Work 3",
      `started at: ${t3.toISOString()}`,
      "ended at: 2026-12-11T16:24:00.000Z",
      "workflow run: 1",
      "workflow step: fix-findings",
      "workflow final: done",
      "---",
      "## Result",
      "<!-- result: the agent's last message -->",
      `Updated the 18-slide presentation ([Client Deck (Canvas deck)](../../files/${slug}/deck.penecho.json)) and [Speaker Notes](../../files/${slug}/notes.md).`,
      "<!-- /result -->",
    ].join("\n"));

    writeDoc(`works/${slug}/work-4.md`, [
      "---",
      `line: ../../lines/${slug}.md`,
      "step: Work 4",
      `started at: ${t4.toISOString()}`,
      "ended at: 2026-12-11T16:31:00.000Z",
      "---",
      "## Result",
      "<!-- result: the agent's last message -->",
      `Reviewed [Client Deck](../../files/${slug}/deck.penecho.json) without modifying it.`,
      "<!-- /result -->",
    ].join("\n"));

    const topic = store.scan(project).topics.find(t => t.slug === slug);
    const line = service.lineFrom(project, topic);
    const work1 = line.stations.find(s => s.id === "work-1");
    const work2 = line.stations.find(s => s.id === "work-2");
    const work3 = line.stations.find(s => s.id === "work-3");
    const work4 = line.stations.find(s => s.id === "work-4");

    assert.deepEqual(work1.pictures.map(p => p.path), [`files/${slug}/deck.png`, `files/${slug}/deck-early.png`, `files/${slug}/shot.png`], "Work 1 keeps its embedded pictures once");
    assert.deepEqual(work2.pictures, [], "Work 2 (review) does not claim a deck saved 35s earlier or a deck updated later by Work 3");
    assert.deepEqual(work2.outputs || [], [], "Work 2 (review) does not claim an existing image saved 35s earlier");
    assert.deepEqual(work3.pictures.map(p => p.path), [`files/${slug}/deck.png`], "Work 3 (fix-findings) includes the updated PPT Canvas picture");
    assert.deepEqual(work4.pictures, [], "Work 4 does not claim an older unmodified Canvas it only mentioned");
    assert.deepEqual(line.pictures.map(p => p.path), [`files/${slug}/deck.png`, `files/${slug}/deck-early.png`, `files/${slug}/shot.png`], "line-level pictures stay deduplicated");

    // Verify conversation detail page renders the PPT Canvas preview card under the workflow result.
    const wfLine = { ...line, stations:line.stations.filter(s => s.id !== "ask-4" && s.id !== "work-4") };
    const ui = loadLineUi({
      line:wfLine,
      files:[
        { path:`files/${slug}/source.pptx`, mtime:t1.getTime() },
        { path:`files/${slug}/deck.penecho.json`, mtime:t3Edit.getTime() },
        { path:`files/${slug}/deck.png`, mtime:t3Edit.getTime() },
        { path:`files/${slug}/notes.md`, mtime:t3Edit.getTime() },
      ],
      pictures:[
        { source:`files/${slug}/deck.penecho.json`, path:`files/${slug}/deck.png`, title:"Client Deck", slides:18 },
      ],
    });
    ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
    ui.context.paintLineLifecycle(ui.proj, wfLine);

    const taskEl = ui.document.querySelector("#lt-task-ask-1");
    const thumb = taskEl.querySelector(`.lt-page-strip .lt-page-thumb[data-act="open-deck"][data-path="files/${slug}/deck.png"]`);
    assert.ok(thumb, "conversation detail page shows the PPT Canvas preview card under the workflow result");
    const editBtn = taskEl.querySelector(`.lt-page-strip .lt-page-edit[data-act="open-canvas"][data-canvas="files/${slug}/deck.penecho.json"]`);
    assert.ok(editBtn, "PPT Canvas preview card includes Edit on canvas button");
    assert.equal(taskEl.querySelector(`.lt-out-pill [data-path="files/${slug}/deck.penecho.json"]`), null, "raw .penecho.json is not emitted as a duplicate document pill");
  } finally {
    cleanup();
  }
});

test("report-linked PPT Canvas renders as a preview card in .lt-page-strip without leaking slide source pills", () => {
  const slug = "ppt-report-links";
  const t1 = Date.parse("2026-12-11T15:12:00.000Z");
  const t2 = Date.parse("2026-12-11T15:44:00.000Z");
  const t3 = Date.parse("2026-12-11T15:52:00.000Z");
  const t3Edit = Date.parse("2026-12-11T16:20:00.000Z");
  const t3End = Date.parse("2026-12-11T16:24:00.000Z");
  const deckJson = `files/${slug}/deck.penecho.json`;
  const deckPng = `files/${slug}/deck.png`;
  const slide1 = `files/${slug}/deck.slide-01.html`;
  const slide2 = `files/${slug}/deck.slide-02.html`;
  const notesMd = `files/${slug}/notes.md`;
  const work3Report = [
    `Updated [Client Deck (Canvas deck)](../../${deckJson}) and [Speaker Notes](../../${notesMd}).`,
    `- [Slide 01](../../${slide1}) · [Slide 02](../../${slide2})`,
  ].join("\n");
  const line = {
    id:slug,
    slug,
    title:"Client Deck",
    status:"done",
    topicPath:`lines/${slug}.md`,
    workflow:{
      id:"slides",
      name:"Slides",
      state:"done",
      resultStepId:"work-3",
      steps:[
        { id:"build", name:"Build", state:"done", workId:"work-1" },
        { id:"review", name:"Check", state:"done", workId:"work-2" },
        { id:"fix", name:"Fix", state:"done", workId:"work-3" },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Improve this deck", when:"2026-12-11 15:12", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", agent:"antigravity", state:"done", startedAt:t1, endedAt:t2, detail:`works/${slug}/work-1.md`, out:"Built deck.", pictures:[{ path:deckPng, title:"Client Deck" }], outputs:[] },
      { id:"work-2", index:2, kind:"work", label:"Work 2", agent:"claude", state:"done", startedAt:t2, endedAt:t3, detail:`works/${slug}/work-2.md`, out:"Checked deck.", fullOut:`Checked [Client Deck](../../${deckJson}).`, pictures:[], outputs:[] },
      // Simulate an un-restarted server where work-3.pictures is still empty and only the markdown report links the Canvas and slide HTMLs.
      { id:"work-3", index:3, kind:"work", label:"Work 3", agent:"antigravity", state:"done", startedAt:t3, endedAt:t3End, detail:`works/${slug}/work-3.md`, out:"Updated deck.", fullOut:work3Report, pictures:[], outputs:[{ kind:"document", path:notesMd, title:"Speaker Notes" }] },
    ],
  };
  const ui = loadLineUi({
    line,
    files:[
      { path:deckJson, mtime:t3Edit },
      { path:deckPng, mtime:t3Edit },
      { path:slide1, mtime:t3Edit },
      { path:slide2, mtime:t3Edit },
      { path:notesMd, mtime:t3Edit },
    ],
    pictures:[
      { source:deckJson, path:deckPng, title:"Client Deck", slides:2, mtime:t3Edit },
    ],
  });
  ui.context.linkedPath = (from, href) => path.posix.normalize(path.posix.join(path.posix.dirname(from), String(href || "").split(/[?#]/)[0]));
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const taskEl = ui.document.querySelector("#lt-task-ask-1");
  const thumb = taskEl.querySelector(`.lt-page-strip .lt-page-thumb[data-act="open-deck"][data-path="${deckPng}"]`);
  assert.ok(thumb, "report-linked PPT Canvas is promoted to a visual preview card in .lt-page-strip");
  assert.ok(taskEl.querySelector(`.lt-page-strip .lt-page-edit[data-act="open-canvas"][data-canvas="${deckJson}"]`), "preview card keeps Edit on canvas button");
  const pills = [...taskEl.querySelectorAll(".lt-file-row .lt-out-pill button")].map(b => b.dataset.path);
  assert.deepEqual(pills, [notesMd], "slide source HTMLs and raw .penecho.json are not emitted as document pills");

  // Review step (work-2) linking a deck updated later by work-3 must not claim a preview card.
  const reviewOuts = vm.runInContext(`collectRunOutputs(project(), project().lines[0], { s:project().lines[0].stations[2], agent:"claude" }, { reportFiles:true })`, ui.context);
  assert.equal(reviewOuts.pics.length, 0, "review step does not promote a Canvas updated after it ended");
  assert.equal(reviewOuts.files.length, 0, "review step does not leak the Canvas as a document pill");

  // Cached/already-complete preview images flip from loading to ready immediately after paint.
  const img = thumb.querySelector("img[data-preview-state]");
  assert.ok(img, "preview card renders an img with data-preview-state");
  Object.defineProperty(img, "complete", { value:true, configurable:true });
  Object.defineProperty(img, "naturalWidth", { value:1280, configurable:true });
  ui.context.syncOutputImageStates(taskEl);
  assert.equal(img.dataset.previewState, "ready", "syncOutputImageStates marks already-loaded images ready");
});

test("slides Canvas in .lt-page-strip renders as a 2x card with Edit on canvas and Download PPT buttons", () => {
  const slug = "slides-strip-card";
  const deckJson = `files/${slug}/deck.penecho.json`;
  const deckPng = `files/${slug}/deck.png`;
  const diagramJson = `files/${slug}/diagram.penecho.json`;
  const diagramPng = `files/${slug}/diagram.png`;
  const pageHtml = `files/${slug}/summary.html`;
  const line = {
    id:slug,
    slug,
    title:"Slides Strip",
    status:"done",
    topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Build the deck and summary page", when:"2026-12-11 16:00", files:[], pictures:[] },
      {
        id:"work-1",
        index:1,
        kind:"work",
        label:"Work 1",
        agent:"antigravity",
        state:"done",
        out:"Done.",
        pictures:[{ path:diagramPng, title:"Architecture" }],
        outputs:[
          { kind:"picture", path:deckPng, title:"GLP-1 Deck" },
          { kind:"page", path:pageHtml, title:"Summary" },
        ],
      },
    ],
  };
  const ui = loadLineUi({
    line,
    files:[
      { path:deckJson, mtime:100 },
      { path:deckPng, mtime:100 },
      { path:diagramJson, mtime:100 },
      { path:diagramPng, mtime:100 },
      { path:pageHtml, mtime:100 },
    ],
    pictures:[
      { source:deckJson, path:deckPng, title:"GLP-1 Deck", slides:18, mtime:100 },
      { source:diagramJson, path:diagramPng, title:"Architecture", slides:0, mtime:100 },
    ],
  });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/ppt.js"), ui.context, { filename:"ppt.js" });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  const taskEl = ui.document.querySelector("#lt-task-ask-1");
  const boxes = [...taskEl.querySelectorAll(".lt-page-strip .lt-page-box")];
  assert.equal(boxes.length, 3);

  const slidesBox = boxes.find(b => b.querySelector(`.lt-page-thumb[data-path="${deckPng}"]`));
  assert.ok(slidesBox && slidesBox.classList.contains("is-slides"), "slides Canvas box gets .is-slides for 2-column sizing");
  assert.ok(slidesBox.querySelector(".lt-slide-card"), "slides Canvas uses framed .lt-slide-card");
  assert.equal(slidesBox.querySelector(".lt-page-edit"), null, "slides Canvas replaces corner icon button with full action buttons");
  const editBtn = slidesBox.querySelector(`.lt-slide-acts [data-act="open-canvas"][data-canvas="${deckJson}"]`);
  const pptBtn = slidesBox.querySelector(`.lt-slide-acts .ppt-download[data-act="ppt-download"][data-canvas="${deckJson}"]`);
  assert.ok(editBtn && /Edit on canvas/.test(editBtn.textContent), "slides card shows Edit on canvas button");
  assert.ok(pptBtn && /Download PPT/.test(pptBtn.textContent), "slides card shows Download PPT button");
  assert.equal(pptBtn.getAttribute("title"), "18 slides");
  assert.equal(slidesBox.querySelector(".lt-page-foot .lt-page-name")?.textContent, "GLP-1 Deck");

  // Busy state sync updates the Download PPT button inside .lt-page-strip cleanly.
  vm.runInContext(`PPT_BUSY.add("${deckJson}"); syncPptButtons("${deckJson}");`, ui.context);
  const busyBtn = slidesBox.querySelector(".ppt-download");
  assert.ok(busyBtn && busyBtn.disabled && /Making PPT/.test(busyBtn.textContent), "syncPptButtons marks strip Download PPT button busy");
  assert.ok(busyBtn.classList.contains("line-pic-edit") && busyBtn.classList.contains("line-ppt-download"));
  vm.runInContext(`PPT_BUSY.delete("${deckJson}"); syncPptButtons("${deckJson}");`, ui.context);
  const idleBtn = slidesBox.querySelector(".ppt-download");
  assert.ok(idleBtn && !idleBtn.disabled && /Download PPT/.test(idleBtn.textContent), "syncPptButtons restores strip Download PPT button");

  // Non-slides Canvas and standalone HTML page remain regular 1-column previews without Download PPT.
  const diagramBox = boxes.find(b => b.querySelector(`.lt-page-thumb[data-path="${diagramPng}"]`));
  const pageBox = boxes.find(b => b.querySelector(`.lt-page-thumb[data-path="${pageHtml}"]`));
  assert.ok(diagramBox && !diagramBox.classList.contains("is-slides") && diagramBox.querySelector(".lt-page-edit"), "non-slides Canvas stays compact");
  assert.equal(diagramBox.querySelector(".ppt-download"), null);
  assert.ok(pageBox && !pageBox.classList.contains("is-slides") && !pageBox.querySelector(".ppt-download"), "normal HTML page stays compact");
});

test("lineReviewAllHTML keeps parent Undo button when parent is reviewed and Subtasks still need review or settling", async () => {
  const subStopped = {
    id:"sub-stopped", slug:"sub-stopped", title:"Stopped Subtask", status:"stopped",
    orchestratedBy:"PE-2130",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Do sub" },
      { id:"work-1", kind:"work", label:"Work 1", state:"off", off:"stopped", reviewed:false, agent:"claude" },
    ],
  };
  const subDoneUnrev = {
    id:"sub-unrev", slug:"sub-unrev", title:"Unreviewed Subtask", status:"done",
    orchestratedBy:"PE-2130",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Do sub 2" },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:false, agent:"claude", out:"Done." },
    ],
  };
  const parent = {
    id:"par", slug:"par", title:"Parent Task", status:"done", orchestratorRef:"PE-2130",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Orchestrate" },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Coordinated." },
    ],
  };
  const otherUnrev = {
    id:"other", slug:"other", title:"Next Task", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Next" },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:false, agent:"claude", out:"Ready." },
    ],
  };

  let subs = [subStopped];
  const ui = loadLineUi({ line:parent });
  ui.proj.lines = [parent, subStopped, otherUnrev];
  const LS = ui.context.LINE_STATUS;
  Object.assign(ui.context, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working" },
    subLinesOf:() => subs,
    lineWorking:LS.lineWorking,
    canMarkReviewed:LS.canMarkReviewed,
    canReview:LS.canReview,
    lineNeedsYou:LS.lineNeedsYou,
    orchAnswers:LS.orchAnswers,
    orchOwned:LS.orchOwned,
    isTodo:LS.isTodo,
    lineState:LS.lineState,
    workRunning:LS.workRunning,
    toReview:LS.toReview,
    lineReviewed:LS.lineReviewed,
    isWork:LS.isWork,
    isEnd:LS.isEnd,
  });

  // 1. Parent is reviewed, 1 Subtask is stopped -> parent bar MUST stay signed off with Undo AND still expose the Subtask picker.
  const wrap = ui.document.createElement("div");
  wrap.innerHTML = ui.context.lineReviewAllHTML(ui.proj, parent);
  const sec1 = wrap.querySelector(".lt-signoff.lt-rall");
  assert.ok(sec1 && sec1.classList.contains("is-done"), "signed-off parent renders .is-done even when a Subtask still needs settling");
  assert.match(sec1.textContent, /Reviewed · Signed off/);
  assert.doesNotMatch(sec1.textContent, /Ready for your sign-off/);
  const undoBtn = sec1.querySelector("[data-act='lt-unreview-line']");
  assert.ok(undoBtn, "parent Undo button remains visible when a Subtask still needs settling");
  assert.equal(undoBtn.dataset.steps, "work-1");
  const treeBtn = sec1.querySelector("[data-act='review-tree-menu']");
  assert.ok(treeBtn, "Subtask tree menu button remains available alongside Undo");
  assert.match(treeBtn.textContent, /With 1 Subtask/);

  // 2. Parent is reviewed (2 results), 1 Subtask is done/unreviewed -> shows All 2 results signed off + Undo + With 1 Subtask.
  parent.stations.push(
    { id:"ask-2", kind:"ask", state:"done", text:"Follow up" },
    { id:"work-2", kind:"work", label:"Work 2", state:"done", reviewed:true, agent:"claude", out:"Done." },
  );
  subs = [subDoneUnrev];
  wrap.innerHTML = ui.context.lineReviewAllHTML(ui.proj, parent);
  const sec2 = wrap.querySelector(".lt-signoff.lt-rall");
  assert.ok(sec2 && sec2.classList.contains("is-done"));
  assert.match(sec2.textContent, /Reviewed · All 2 results signed off/);
  assert.equal(sec2.querySelector("[data-act='lt-unreview-line']")?.dataset.steps, "work-1,work-2");
  assert.ok(sec2.querySelector("[data-act='review-tree-menu']"));

  // 3. Parent has NO reviewed runs of its own and Subtask needs review -> keeps Ready for your sign-off + With 1 Subtask without Undo.
  const parentNoReviewable = { ...parent, stations:[{ id:"ask-1", kind:"ask", state:"done", text:"Only ask" }] };
  wrap.innerHTML = ui.context.lineReviewAllHTML(ui.proj, parentNoReviewable);
  const sec3 = wrap.querySelector(".lt-signoff.lt-rall");
  assert.ok(sec3 && !sec3.classList.contains("is-done"));
  assert.match(sec3.textContent, /Ready for your sign-off/);
  assert.equal(sec3.querySelector("[data-act='lt-unreview-line']"), null);
  assert.ok(sec3.querySelector("[data-act='review-tree-menu']"));

  // 4. Clicking Undo on the signed-off parent unreviews its reviewed stations via /review.
  await ui.ACT["lt-unreview-line"](sec2.querySelector("[data-act='lt-unreview-line']"));
  const reviewCalls = ui.calls.filter(c => c.url.endsWith("/review") && c.body?.reviewed === false);
  assert.deepEqual(reviewCalls.map(c => c.body.step), ["work-1", "work-2"]);
  assert.equal(parent.stations[1].reviewed, false);
  assert.equal(parent.stations[3].reviewed, false);
});

test("Task More menu (line-menu) and sidebar menu (rail-line-menu) offer Mark unreviewed and unreview Tasks", async () => {
  const subStopped = {
    id:"sub-stopped", slug:"sub-stopped", title:"Stopped Subtask", status:"stopped",
    orchestratedBy:"PE-2130", topicPath:"lines/sub-stopped.md",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Do sub" },
      { id:"work-1", kind:"work", label:"Work 1", state:"off", off:"stopped", reviewed:false, agent:"claude" },
    ],
  };
  const subReviewed = {
    id:"sub-done", slug:"sub-done", title:"Reviewed Subtask", status:"done", landed:true,
    orchestratedBy:"PE-2130", orchOwned:true, topicPath:"lines/sub-done.md",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Do sub done" },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Done." },
    ],
  };
  const parentReviewed = {
    id:"par-done", slug:"par-done", title:"Reviewed Parent", status:"done", landed:true,
    orchestratorRef:"PE-2130", topicPath:"lines/par-done.md", topicHash:"h1",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Parent", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Done.", files:[], pictures:[] },
    ],
  };
  const unreviewedTask = {
    id:"unrev", slug:"unrev", title:"Unreviewed Task", status:"done", topicPath:"lines/unrev.md", topicHash:"h2",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Run", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:false, agent:"claude", out:"Output.", files:[], pictures:[] },
    ],
  };

  let openedMenus = [];
  const ui = loadLineUi({ line:parentReviewed });
  if (ui.context.window?.Element?.prototype) ui.context.window.Element.prototype.getClientRects ||= () => [];
  ui.proj.lines = [parentReviewed, subStopped, subReviewed, unreviewedTask];
  const LS = ui.context.LINE_STATUS;
  const bgLine = {
    id:"bg-sub", slug:"bg-sub", title:"Background Reviewed Subtask", status:"done", landed:true,
    orchestratedBy:"PE-999", topicPath:"lines/bg-sub.md", topicHash:"hb",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Bg" },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"claude", out:"Done." },
    ],
  };
  const bgSummary = {
    id:"p2", name:"Other Project",
    lines:[
      { id:"bg-parent", title:"Bg Parent", status:"done", orchestratorRef:"PE-999", shown:"landed", canReviewLine:false, canUnreviewLine:true },
      { id:"bg-sub", title:"Background Reviewed Subtask", status:"done", landed:true, orchestratedBy:"PE-999", shown:"landed", canReviewLine:false, canUnreviewLine:true },
    ],
    backlog:[],
  };
  const bgProj = { id:"p2", name:"Other Project", lines:[bgLine], backlog:[] };
  ui.S.cur = "p1";
  ui.S.projects = [ui.proj, bgSummary];

  Object.assign(ui.context, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working", review:"To review" },
    allLines:p => [...(p?.lines || []), ...(p?.landed || []), ...(p?.backlog || [])],
    subLinesOf:(p, l) => (p?.lines || []).filter(x => x.orchestratedBy && x.orchestratedBy === l.orchestratorRef),
    lineWorking:LS.lineWorking,
    canMarkReviewed:LS.canMarkReviewed,
    canMarkUnreviewed:LS.canUnreviewLine,
    canReview:LS.canReview,
    lineNeedsYou:LS.lineNeedsYou,
    orchAnswers:LS.orchAnswers,
    orchOwned:LS.orchOwned,
    isTodo:LS.isTodo,
    lineState:LS.lineState,
    workRunning:LS.workRunning,
    toReview:LS.toReview,
    lineReviewed:LS.lineReviewed,
    shownState:LS.shownState,
    isWork:LS.isWork,
    isEnd:LS.isEnd,
    isYours:LS.isYours,
    project:id => (id === "p2" ? bgProj : ui.proj),
    summaryOf:id => (id === "p2" ? bgSummary : ui.proj),
    railLineHidden:(l, _state, _del, sub) => !sub && l.status === "done" && !l.orchestratorRef,
    railPick:p => {
      const byId = new Map();
      for (const l of p.lines || []) {
        const live = p.id === "p1";
        byId.set(l.id, {
          id:l.id, pid:p.id, title:l.title,
          state:live ? LS.shownState(l) : (l.shown || "landed"),
          running:Boolean(l.running),
          pinned:false,
          unread:false,
          hasSubLines:Boolean(l.orchestratorRef),
          canReviewLine:live ? LS.canMarkReviewed(l) : Boolean(l.canReviewLine),
          canUnreviewLine:live ? LS.canUnreviewLine(l) : Boolean(l.canUnreviewLine),
        });
      }
      return { byId };
    },
    openMenu:(_anchor, items) => { openedMenus = items; },
    closeMenu:() => {},
    currentMenuAnchor:() => null,
    isSaving:() => false,
    railLineKey:(pid, id) => `${pid}:${id}`,
    railLineActionAnchor:() => null,
    settleEnd:() => {},
  });

  // 1. Task header More menu (line-menu) on reviewed parent with unreviewed Subtask shows BOTH Mark reviewed… and Mark unreviewed.
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  const headBtn = ui.document.querySelector(".lp-line-menu[data-act='line-menu']");
  assert.ok(headBtn, "rendered header More button");
  ui.ACT["line-menu"](headBtn);
  const taskGroup1 = openedMenus.find(g => g.group === "This Task")?.items || [];
  assert.ok(taskGroup1.some(i => i.label === "Mark reviewed…"), "parent with open Subtask keeps Mark reviewed…");
  const unrevItem1 = taskGroup1.find(i => i.label === "Mark unreviewed");
  assert.ok(unrevItem1 && !unrevItem1.disabled, "Task More menu shows enabled Mark unreviewed");

  // 2. Project Home More menu (not inHeader) on reviewed Task also shows Mark unreviewed.
  const homeBtn = ui.document.createElement("button");
  homeBtn.className = "hd-more";
  homeBtn.dataset.line = parentReviewed.id;
  ui.ACT["line-menu"](homeBtn);
  const taskGroupHome = openedMenus.find(g => g.group === "This Task")?.items || [];
  assert.ok(taskGroupHome.some(i => i.label === "Mark unreviewed"), "Home Task More menu shows Mark unreviewed");

  // 3. Task More menu hides Mark unreviewed for unreviewed, archived, or readOnly Tasks.
  const unrevBtn = ui.document.createElement("button");
  unrevBtn.className = "lp-line-menu";
  unrevBtn.dataset.line = unreviewedTask.id;
  ui.ACT["line-menu"](unrevBtn);
  assert.equal((openedMenus.find(g => g.group === "This Task")?.items || []).some(i => i.label === "Mark unreviewed"), false);

  parentReviewed.archived = true;
  ui.ACT["line-menu"](headBtn);
  assert.equal((openedMenus.find(g => g.group === "This Task")?.items || []).some(i => i.label === "Mark unreviewed"), false);
  parentReviewed.archived = false;

  ui.proj.readOnly = true;
  ui.ACT["line-menu"](headBtn);
  assert.equal((openedMenus.find(g => g.group === "This Task")?.items || []).some(i => i.label === "Mark unreviewed"), false);
  ui.proj.readOnly = false;

  // 4. Triggering Mark unreviewed from Task More menu calls /review with reviewed:false and moves Task back.
  await unrevItem1.fn();
  assert.ok(ui.calls.some(c => c.url === "/projects/p1/topics/par-done/review" && c.body.step === "work-1" && c.body.reviewed === false));
  assert.equal(parentReviewed.stations[1].reviewed, false);
  assert.equal(ui.toasts.includes("Moved back to To review"), false);
  parentReviewed.stations[1].reviewed = true;

  // 5. Sidebar menu (rail-line-menu) on reviewed Subtask shows enabled Mark unreviewed (instead of disabled Mark reviewed).
  const railItem = ui.document.createElement("div");
  railItem.className = "rail-line-item";
  const railBtn = ui.document.createElement("button");
  railBtn.className = "rail-line";
  railBtn.dataset.p = "p1";
  railBtn.dataset.line = subReviewed.id;
  const railMore = ui.document.createElement("button");
  railMore.className = "rail-line-more";
  railItem.append(railBtn, railMore);
  ui.ACT["rail-line-menu"](railMore);
  const railUnrev = openedMenus.find(i => i.label === "Mark unreviewed");
  assert.ok(railUnrev && !railUnrev.disabled, "sidebar menu shows enabled Mark unreviewed for reviewed Subtask");
  assert.equal(openedMenus.some(i => i.label === "Mark reviewed"), false);

  // Triggering Mark unreviewed from sidebar menu on an orchOwned Subtask unreviews it cleanly.
  await railUnrev.fn();
  assert.ok(ui.calls.some(c => c.url === "/projects/p1/topics/sub-done/review" && c.body.step === "work-1" && c.body.reviewed === false));
  assert.equal(subReviewed.stations[1].reviewed, false);

  // 6. Sidebar menu on reviewed parent with open Subtasks shows BOTH Mark unreviewed and Mark reviewed….
  railBtn.dataset.line = parentReviewed.id;
  ui.ACT["rail-line-menu"](railMore);
  assert.ok(openedMenus.some(i => i.label === "Mark unreviewed" && !i.disabled));
  assert.ok(openedMenus.some(i => i.label === "Mark reviewed…"));

  // 7. Sidebar menu on unreviewed Task shows Mark reviewed (enabled), not Mark unreviewed.
  railBtn.dataset.line = unreviewedTask.id;
  ui.ACT["rail-line-menu"](railMore);
  assert.ok(openedMenus.some(i => i.label === "Mark reviewed" && !i.disabled));
  assert.equal(openedMenus.some(i => i.label === "Mark unreviewed"), false);

  // 8. Sidebar menu on background project summary with canUnreviewLine:true shows Mark unreviewed and unreviews it.
  railBtn.dataset.p = "p2";
  railBtn.dataset.line = "bg-sub";
  ui.ACT["rail-line-menu"](railMore);
  const bgUnrev = openedMenus.find(i => i.label === "Mark unreviewed");
  assert.ok(bgUnrev && !bgUnrev.disabled, "background project sidebar menu shows Mark unreviewed");
  await bgUnrev.fn();
  assert.ok(ui.calls.some(c => c.url === "/projects/p2/topics/bg-sub/review" && c.body.step === "work-1" && c.body.reviewed === false));
  assert.equal(bgLine.stations[1].reviewed, false);
});

test("attached image preview keeps full opacity while pending and preserves the exact img DOM node across save and send morphs", () => {
  const css = lineCss();
  assert.match(css, /\.pic-preview:not\(\.lp-draw-blank\):disabled \{[^}]*opacity:\s*1/, "pending attachment preview button keeps full opacity without 0.55->1.0 flash");

  const blobUrl = "blob:http://localhost/attached-191";
  const imgPath = "files/img-morph/image-191-2.png";
  const retained = new Map();
  const line = {
    id:"img-morph", slug:"img-morph", title:"Image morph test", status:"waiting",
    running:false,
    stations:[
      { id:"ask-1", kind:"ask", state:"done", when:"15:50", text:"Earlier request", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", out:"Done.", pictures:[], files:[] },
      {
        id:"saving-1", kind:"ask", state:"todo", unsent:true, via:"Not sent", canFinishUnsent:true, when:"15:55",
        text:"Attach and send without blink",
        pendingFiles:[{ name:"image-191.png", image:true, url:blobUrl }],
        files:[], pictures:[],
      },
    ],
  };

  const ui = paintLine(line, {
    sentImagePreviewUrl:(_p, rel, serverUrl) => retained.get(rel) || serverUrl,
  });
  const tasksEl = ui.document.querySelector("#lpTasks");
  const initialBtn = tasksEl.querySelector("#lt-task-saving-1 .pic-preview");
  const initialImg = initialBtn?.querySelector("img");
  assert.ok(initialBtn && initialImg, "optimistic pending image preview renders immediately");
  assert.equal(initialBtn.disabled, true);
  assert.equal(initialBtn.getAttribute("data-act"), null);
  assert.equal(initialImg.getAttribute("src"), blobUrl);

  // 1. Server save lands: station swaps from saving-1/pendingFiles to ask-2/files with retained blob preview.
  retained.set(imgPath, blobUrl);
  ui.context.project().files.push({ path:imgPath, size:112000, mtime:1797091000000 });
  line.stations[2] = {
    id:"ask-2", kind:"ask", state:"todo", unsent:true, via:"Not sent", canFinishUnsent:true, when:"15:55",
    text:"Attach and send without blink",
    files:[{ path:imgPath, name:"image-191-2.png", image:true }], pictures:[],
  };
  ui.context.paintLineLifecycle(ui.context.project(), line);

  const savedBtn = tasksEl.querySelector("#lt-task-ask-2 .pic-preview");
  const savedImg = savedBtn?.querySelector("img");
  assert.equal(savedBtn, initialBtn, "morphNode patches .pic-preview button in place when data-act arrives");
  assert.equal(savedImg, initialImg, "exact same <img> DOM node survives optimistic -> saved handoff");
  assert.equal(savedBtn.disabled, false);
  assert.equal(savedBtn.getAttribute("data-act"), "preview-asset");
  assert.equal(savedBtn.getAttribute("data-path"), imgPath);
  assert.equal(savedImg.getAttribute("src"), blobUrl, "src stays on decoded local blob without re-fetching");

  // 2. User clicks Run/Steer (unsent true -> false, moving from .lt-groups-unsent into .lt-groups,
  // appending .ln-bubble-foot after .ln-ask-row, and dropping .ln-draft-head & .unsent-box).
  line.stations[2] = { ...line.stations[2], unsent:false, via:"" };
  ui.context.paintLineLifecycle(ui.context.project(), line);

  const sentBtn = tasksEl.querySelector("#lt-task-ask-2 .pic-preview");
  const sentImg = sentBtn?.querySelector("img");
  assert.equal(sentBtn, initialBtn, "exact same .pic-preview button survives unsent -> sent transition");
  assert.equal(sentImg, initialImg, "exact same <img> DOM node survives unsent -> sent transition");
  assert.equal(sentImg.getAttribute("src"), blobUrl);
  assert.ok(tasksEl.querySelector("#lt-task-ask-2 .ln-bd > .ln-ask-row + .ln-bubble-foot > .ln-tm.ln-ask-tm"), "hover timestamp appends cleanly in below-bubble footer after .ln-ask-row");
  assert.equal(tasksEl.querySelector("#lt-task-ask-2 .ln-draft-head"), null, "draft header removed cleanly");
  assert.equal(tasksEl.querySelector(".lt-groups-unsent"), null, "unsent group removed once draft is sent");
});

test("steering a draft with 2 images into an active run moves the exact img DOM nodes into .lt-added without reloading", () => {
  const imgA = "files/steer-pics/drawing-2.png";
  const imgB = "files/steer-pics/drawing-3.png";
  const line = {
    id:"steer-pics", slug:"steer-pics", title:"Steer images test", status:"working",
    running:true, runAgent:"claude", runStep:"work-1",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", when:"10:44", text:"Earlier request", files:[{ path:"files/steer-pics/drawing.png", name:"drawing.png", image:true }], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", now:"Working…", out:"", pictures:[], files:[] },
      {
        id:"ask-2", kind:"ask", state:"todo", unsent:true, via:"Not sent", canFinishUnsent:true, when:"10:53",
        text:"Steer with two drawings",
        files:[
          { path:imgA, name:"drawing-2.png", image:true },
          { path:imgB, name:"drawing-3.png", image:true },
        ],
        pictures:[],
      },
    ],
  };

  const ui = paintLine(line);
  ui.context.project().files.push(
    { path:"files/steer-pics/drawing.png", size:1000, mtime:100 },
    { path:imgA, size:2000, mtime:200 },
    { path:imgB, size:3000, mtime:300 },
  );
  ui.context.paintLineLifecycle(ui.context.project(), line);

  const tasksEl = ui.document.querySelector("#lpTasks");
  const draftImgs = [...tasksEl.querySelectorAll("#lt-task-ask-2 .pic-preview img")];
  assert.equal(draftImgs.length, 2, "draft renders both attached images");
  const [draftImgA, draftImgB] = draftImgs;
  const srcA = draftImgA.getAttribute("src");
  const srcB = draftImgB.getAttribute("src");
  assert.match(srcA, /drawing-2\.png/);
  assert.match(srcB, /drawing-3\.png/);

  // 1. Optimistic steer (asksSent with mode === 'steer'): moves directly into ask-1's .lt-added[data-step="ask-2"].
  ui.context.asksSent("ask-2", "claude", "steer")(line);
  ui.context.paintLineLifecycle(ui.context.project(), line);

  assert.equal(tasksEl.querySelector(".lt-groups-unsent"), null, "unsent group removed once draft is steered");
  const addedBlock = tasksEl.querySelector('#lt-task-ask-1 .lt-added[data-step="ask-2"]');
  assert.ok(addedBlock, "steered draft renders inside active task's .lt-added block on frame 1");
  const steeredImgs = [...addedBlock.querySelectorAll(".pic-preview img")];
  assert.equal(steeredImgs.length, 2);
  assert.equal(steeredImgs[0], draftImgA, "first <img> DOM node is preserved intact when steered into .lt-added");
  assert.equal(steeredImgs[1], draftImgB, "second <img> DOM node is preserved intact when steered into .lt-added");
  assert.equal(steeredImgs[0].getAttribute("src"), srcA);
  assert.equal(steeredImgs[1].getAttribute("src"), srcB);

  // 2. Server state lands with ask-2 placed before work-1 (no steerWork field needed): exact same <img> nodes remain.
  const steeredAsk = { id:"ask-2", kind:"ask", state:"done", unsent:false, via:"", when:"10:53", text:"Steer with two drawings", files:line.stations[2].files, pictures:[] };
  line.stations = [line.stations[0], steeredAsk, line.stations[1]];
  ui.context.paintLineLifecycle(ui.context.project(), line);

  const landedImgs = [...tasksEl.querySelectorAll('#lt-task-ask-1 .lt-added[data-step="ask-2"] .pic-preview img')];
  assert.equal(landedImgs.length, 2);
  assert.equal(landedImgs[0], draftImgA, "first <img> DOM node survives server state landing after steer");
  assert.equal(landedImgs[1], draftImgB, "second <img> DOM node survives server state landing after steer");
});

test("morphChildren preserves mounted .fl-page-frame iframes without moving them when siblings have data-morph-key", () => {
  const line = {
    id:"iframe-safe", slug:"iframe-safe", title:"Iframe safe", status:"done",
    stations:[{ id:"ask-1", kind:"ask", state:"done", text:"Hello", files:[], pictures:[] }],
  };
  const ui = paintLine(line);
  const parent = ui.document.createElement("div");
  const host = ui.document.createElement("div");
  host.setAttribute("data-morph-key", "frame-box");
  const frame = ui.document.createElement("iframe");
  frame.className = "fl-page-frame";
  host.appendChild(frame);
  parent.appendChild(host);

  const next = ui.document.createElement("div");
  const nextHost = ui.document.createElement("div");
  nextHost.setAttribute("data-morph-key", "frame-box");
  nextHost.className = "updated";
  next.appendChild(nextHost);

  let moved = false;
  const origInsert = parent.insertBefore.bind(parent);
  parent.insertBefore = (...args) => { moved = true; return origInsert(...args); };
  ui.context.morphChildren(parent, next);
  assert.equal(moved, false, "node with mounted iframe is never moved by keyed morphing");
  assert.equal(host.className, "updated");
});

test("result card deduplicates opening lead sentence wrapped in inline Markdown, spanning emphasis, inline Result prefix, and list-only results", () => {
  const renderResult = (out) => {
    const line = {
      id:"dedup-lead", slug:"dedup-lead", title:"Dedup lead", status:"done", topicPath:"lines/dedup-lead.md",
      stations:[
        { id:"ask-1", index:0, kind:"ask", state:"done", text:"Did restart lose processes?", files:[], pictures:[] },
        { id:"work-1", index:1, kind:"work", state:"done", reviewed:false, agent:"antigravity", took:"5 min", out, files:[], pictures:[] },
      ],
    };
    const ui = loadLineUi({ line, files:[] });
    ui.context.texPrep = s => String(s ?? "");
    vm.runInContext(require("../helpers/source.js").source("apps/web/lines/markdown.js"), ui.context, { filename:"markdown.js" });
    ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
    ui.context.paintLineLifecycle(ui.proj, line);
    const card = ui.document.querySelector("#lt-task-ask-1 .lt-res");
    const head = card?.querySelector(".lt-res-head.ln-lead");
    return {
      lead: head?.textContent?.trim() || "",
      headTag: head?.tagName || "",
      headLinks: head ? [...head.querySelectorAll("a[href]")].map(a => ({ text: a.textContent, href: a.getAttribute("href"), inButton: Boolean(a.closest("button")) })) : [],
      headOpenBtn: card?.querySelector(".lt-res-head-open") || null,
      mdText: card?.querySelector(".lt-res-md")?.textContent?.replace(/\s+/g, " ").trim() || "",
      mdHtml: card?.querySelector(".lt-res-md")?.innerHTML || "",
    };
  };

  // 1. Exact screenshot bug: bold-wrapped opening sentence followed by second sentence in same paragraph.
  {
    const r = renderResult("**No — restarting PenEcho did not lose your running processes.** Both Tasks actually **kept running in the background** across the restart (no code was changed in this Run).");
    assert.equal(r.lead, "No — restarting PenEcho did not lose your running processes.");
    assert.equal(r.mdText, "Both Tasks actually kept running in the background across the restart (no code was changed in this Run).");
    assert.doesNotMatch(r.mdText, /restarting PenEcho did not lose/);
    assert.match(r.mdHtml, /<strong>kept running in the background<\/strong>/);
  }

  // 2. Other inline Markdown wrappers around the opening sentence (*, __, _, backticks, links).
  for (const [label, md] of [
    ["italic *", "*Sentence one.* Sentence two."],
    ["bold __", "__Sentence one.__ Sentence two."],
    ["italic _", "_Sentence one._ Sentence two."],
    ["code", "`Sentence one.` Sentence two."],
    ["link", "[Sentence one.](https://example.com) Sentence two."],
    ["nested bold link", "**[Sentence one.](https://example.com)** Sentence two."],
    ["bold+italic ***", "***Sentence one.*** Sentence two."],
    ["space before closing **", "**Sentence one. **Sentence two."],
  ]) {
    const r = renderResult(md);
    assert.equal(r.lead, "Sentence one.", `${label}: lead`);
    assert.equal(r.mdText, "Sentence two.", `${label}: body omits duplicate lead`);
  }

  // 3. Emphasis spanning past the lead into the rest of the paragraph leaves no dangling markers.
  {
    const r = renderResult("**Sentence one. Sentence two.** Sentence three.");
    assert.equal(r.lead, "Sentence one.");
    assert.equal(r.mdText, "Sentence two. Sentence three.");
    assert.doesNotMatch(r.mdHtml, /\*\*/, "no dangling ** marker left in rendered HTML");
    assert.match(r.mdHtml, /<strong>Sentence two\.<\/strong> Sentence three\./);
  }

  // 4. Inline Result:/Summary: prefix and bold-only Result: label before paragraph.
  {
    const r1 = renderResult("**Result:** Fixed the bug. Added regression tests.");
    assert.equal(r1.lead, "Fixed the bug.");
    assert.equal(r1.mdText, "Added regression tests.");

    const r2 = renderResult("Summary: Fixed the bug. Added regression tests.");
    assert.equal(r2.lead, "Fixed the bug.");
    assert.equal(r2.mdText, "Added regression tests.");

    const r3 = renderResult("**Result:**\n\nFixed the bug. Added regression tests.");
    assert.equal(r3.lead, "Fixed the bug.");
    assert.doesNotMatch(r3.mdText, /Fixed the bug/);
    assert.match(r3.mdText, /Added regression tests\./);

    for (const [label, md] of [
      ["plain Result: + bold sentence", "Result: **Fixed it.** More details."],
      ["bold Result: + bold sentence", "**Result:** **Fixed it.** More details."],
      ["bold Result + colon + bold sentence", "**Result**: **Fixed it.** More details."],
    ]) {
      const r = renderResult(md);
      assert.equal(r.lead, "Fixed it.", `${label}: lead`);
      assert.equal(r.mdText, "More details.", `${label}: body omits duplicate lead`);
    }
  }

  // 5. List-only results where workSummaryParts pulls lead from points.shift() do not repeat item 1.
  {
    const r = renderResult("- First item with **bold** text.\n- Second item.");
    assert.equal(r.lead, "First item with bold text.");
    assert.equal(r.mdText, "Second item.");
    assert.doesNotMatch(r.mdText, /First item/);
  }

  // 6. Promoted leads containing Markdown links preserve clickable destinations without nesting <a> inside <button>.
  {
    const rBullet = renderResult("- [Open report](https://example.com)");
    assert.equal(rBullet.lead, "Open report");
    assert.equal(rBullet.mdText, "");
    assert.equal(rBullet.headTag, "DIV");
    assert.deepEqual(rBullet.headLinks, [{ text: "Open report", href: "https://example.com", inButton: false }]);
    assert.equal(rBullet.headOpenBtn?.dataset.act, "line-work");

    const rPara = renderResult("[Open report](https://example.com)");
    assert.equal(rPara.lead, "Open report");
    assert.equal(rPara.mdText, "");
    assert.deepEqual(rPara.headLinks, [{ text: "Open report", href: "https://example.com", inButton: false }]);

    const rMulti = renderResult("See [report](https://example.com) for details. Next step.");
    assert.equal(rMulti.lead, "See report for details.");
    assert.equal(rMulti.mdText, "Next step.");
    assert.deepEqual(rMulti.headLinks, [{ text: "report", href: "https://example.com", inButton: false }]);

    const rSpan = renderResult("[Sentence one. Sentence two.](https://example.com) Sentence three.");
    assert.equal(rSpan.lead, "Sentence one.");
    assert.equal(rSpan.mdText, "Sentence two. Sentence three.");
    assert.deepEqual(rSpan.headLinks, [{ text: "Sentence one.", href: "https://example.com", inButton: false }]);
    assert.match(rSpan.mdHtml, /<a href="https:\/\/example\.com"[^>]*>Sentence two\.<\/a>/);
  }

  // 7. Literal Markdown characters inside inline code are preserved in the lead and deduplicated in the body.
  {
    const rGlob = renderResult("Fixed `*.js`. Next step.");
    assert.equal(rGlob.lead, "Fixed *.js.");
    assert.equal(rGlob.mdText, "Next step.");
    assert.equal(rGlob.headTag, "BUTTON");

    const rMix = renderResult("Fixed `*.js`, `_init_`, and `![img](x.png)`. Next step.");
    assert.equal(rMix.lead, "Fixed *.js, _init_, and ![img](x.png).");
    assert.equal(rMix.mdText, "Next step.");

    const rCodeLink = renderResult("See [`*.js`](https://example.com) now. Next step.");
    assert.equal(rCodeLink.lead, "See *.js now.");
    assert.equal(rCodeLink.mdText, "Next step.");
    assert.deepEqual(rCodeLink.headLinks, [{ text: "*.js", href: "https://example.com", inButton: false }]);
  }
});

test("folded workflow steps still render clickable agent trail with Causal Echo, and unmatched workflow steps still surface executed Run agents", () => {
  const line = {
    id:"wf-folded-agents",
    slug:"wf-folded-agents",
    title:"One-Click Task to Routine",
    status:"done",
    topicPath:"lines/wf-folded-agents.md",
    workflow:{
      id:"quick-design",
      name:"Quick design",
      run:2,
      state:"done",
      resultStepId:"work-4",
      steps:[
        { id:"design", name:"Design", state:"skipped", why:"Not run", workId:"" },
      ],
    },
    workflowRuns:[
      {
        id:"coding",
        name:"Coding task",
        run:1,
        state:"done",
        resultStepId:"work-3",
        totalDurationMs:1269000,
        steps:[
          { id:"build", name:"Build", state:"done", workId:"work-1", agent:"Antigravity · gemini-4-neon · high effort", agentId:"antigravity", durationMs:614000 },
          {
            id:"review", name:"Review", state:"done", isChecking:true, workId:"work-2", agent:"Codex · medium effort", agentId:"codex", durationMs:139000,
            review:{ verdict:{ p0:0, p1:1, p2:2, p3:0 }, findings:[{ sev:"P1", text:"Mobile button hidden" }] },
          },
          { id:"fix-findings", name:"Fix what the review found", state:"done", fixes:"review", workId:"work-3", agent:"Antigravity · gemini-4-neon · high effort", agentId:"antigravity", durationMs:516000 },
        ],
      },
      {
        id:"quick-design",
        name:"Quick design",
        run:2,
        state:"done",
        resultStepId:"work-4",
        steps:[
          { id:"design", name:"Design", state:"skipped", why:"Not run", workId:"" },
        ],
      },
    ],
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Implement feature", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", state:"done", agent:"antigravity", label:"Work 1", took:"10 min", out:"Built feature.", files:[], pictures:[] },
      { id:"ask-wf-1", index:2, kind:"ask", state:"done", workflow:{ run:1, step:"review" }, text:'Workflow "Coding task": Review.', files:[], pictures:[] },
      { id:"work-2", index:3, kind:"work", state:"done", agent:"codex", label:"Work 2", took:"2 min", out:"Found 1 P1 and 2 P2.", files:[], pictures:[] },
      { id:"ask-wf-2", index:4, kind:"ask", state:"done", workflow:{ run:1, step:"fix-findings" }, text:'Workflow "Coding task": Fix what the review found.', files:[], pictures:[] },
      { id:"work-3", index:5, kind:"work", state:"done", agent:"antigravity", label:"Work 3", took:"9 min", out:"Fixed the P1 finding.", files:[], pictures:[] },
      { id:"ask-2", index:6, kind:"ask", state:"done", text:"Refine wording and dropdown", files:[], pictures:[] },
      { id:"work-4", index:7, kind:"work", state:"done", agent:"antigravity", savedAgent:"Antigravity · gemini-4-neon · xhigh effort", label:"Work 4", took:"17 min", out:"Refined wording and dropdown.", files:[], pictures:[] },
    ],
  };

  const ui = loadLineUi({
    line,
    files:[],
    docs:{
      "works/wf-folded-agents/work-1.md":"# Work 1\n\n## Result\nBuilt feature.",
      "works/wf-folded-agents/work-2.md":"# Work 2\n\n## Result\nFound 1 P1 and 2 P2.",
      "works/wf-folded-agents/work-3.md":"# Work 3\n\n## Result\nFixed the P1 finding.",
      "works/wf-folded-agents/work-4.md":"# Work 4\n\n## Result\nRefined wording and dropdown.",
    },
  });
  ui.context.WF = { loaded:true, list:[], rules:{ enabled:true, showSteps:true, showHelpers:true, allowChange:true } };
  ui.context.agentInfo = id => ({ antigravity:{ name:"Antigravity" }, codex:{ name:"Codex" } }[id] || { name:id });
  ui.context.av = (id, size) => `<span class="av" data-av="${id}" data-size="${size}">${id.slice(0, 2)}</span>`;
  ui.context.fillPanel = () => {};
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);

  // 1. Fold Coding task Steps > and verify the folded agent line still renders all 3 steps + avatars + Causal Echo.
  const toggle1 = ui.document.querySelector("#lt-task-ask-1 .lt-jhead-toggle");
  assert.equal(toggle1.getAttribute("aria-expanded"), "true");
  ui.ACT["lt-steps"](toggle1);
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-ledger"), null, "clicking Steps collapses the full ledger");
  const foldedAgents = ui.document.querySelector("#lt-task-ask-1 .lt-wf-folded .lt-wf-folded-agents");
  assert.ok(foldedAgents, "folded workflow still shows compact agent trail");
  const chips = [...foldedAgents.querySelectorAll(".lt-wfa-step")];
  assert.equal(chips.length, 3, "folded agent trail lists all 3 executed workflow steps");
  assert.deepEqual(
    chips.map(c => `${c.querySelector(".lt-wfa-nm")?.textContent}:${c.querySelector(".lt-wfa-ag")?.textContent}`),
    ["Build:Antigravity", "Review:Codex", "Fix what the review found:Antigravity"],
  );
  assert.ok(chips[0].querySelector(".lt-lbadge.is-ok"), "folded agent trail keeps Pic 3 green check badge on avatar");
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-wf-folded .lt-found"), "folded review findings stay visible beneath agent trail");

  // Clicking a folded agent chip opens that step in Node Detail and syncs aria-pressed.
  ui.ACT["line-work"](chips[1]);
  assert.equal(ui.document.querySelector("#lpPanel").dataset.step, "work-2");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-wfa-step[data-step='work-2']").getAttribute("aria-pressed"), "true");

  // Hovering a Relay Baton segment echoes the folded step chip, and hovering a folded chip echoes its baton segment.
  const Evt = ui.document.defaultView?.Event || globalThis.Event;
  const revSeg = ui.document.querySelector("#lt-task-ask-1 .lt-baton-seg[data-echo-step='review']");
  revSeg.dispatchEvent(new Evt("mouseover", { bubbles:true }));
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-wfa-step[data-wf-step='review']").classList.contains("is-echo"), "Relay Baton hover echoes folded step chip");
  ui.document.querySelector("#lt-task-ask-1 .lt-wfa-step[data-wf-step='build']").dispatchEvent(new Evt("mouseover", { bubbles:true }));
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-baton-seg[data-echo-step='build']").classList.contains("is-echo-seg"), "folded step chip hover echoes Relay Baton segment");

  // 2. Defensive fallback: Turn 2 has 0 matched workflow steps while work-4 executed -> agent row still renders both expanded and folded.
  const fallbackRow = ui.document.querySelector("#lt-task-ask-2 .lt-ledger .wf-step-row[data-step='work-4']");
  assert.ok(fallbackRow, "unmatched workflow step list still surfaces executed Run agent row");
  assert.match(fallbackRow.textContent, /Antigravity/);
  assert.match(fallbackRow.textContent, /17 min/);

  const toggle2 = ui.document.querySelector("#lt-task-ask-2 .lt-jhead-toggle");
  ui.ACT["lt-steps"](toggle2);
  const foldedFallback = ui.document.querySelector("#lt-task-ask-2 .lt-wf-folded .lt-wfa-step[data-step='work-4']");
  assert.ok(foldedFallback, "folded unmatched workflow still shows executed Run agent chip");
  assert.match(foldedFallback.textContent, /Antigravity/);
  assert.match(foldedFallback.textContent, /17 min/);

  // 3. CSS removes duplicate border-top when Relay Baton separates workflow from result.
  const lineCss = require("../helpers/source.js").source("apps/web/lines/line.css");
  assert.match(lineCss, /\.lt-res\.is-after-wf\.has-baton\s*\{[^}]*border-top:\s*0/);
});

test("deleting a stopped Run leaves no stale Waiting to start status, and sent Ask bubbles have hover/focus tools with Delete", () => {
  // 1. After deleting a stopped Run on a settled Task, the orphaned sent Ask ("test") must NOT show "Waiting to start…",
  // and its bubble must expose .lp-tools with Copy, Refer, and Delete (yours-drop).
  const settledLine = {
    id:"t-orphaned",
    slug:"t-orphaned",
    title:"Workflow final result design",
    status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Fix what the review found", when:"2026-12-12 10:00", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"codex", out:"Fixed both verification defects.", files:[], pictures:[] },
      { id:"ask-2", kind:"ask", state:"done", text:"test", when:"2026-12-12 10:05", files:[], pictures:[] },
    ],
  };
  const ui = paintLine(settledLine);
  const ask2Card = ui.document.querySelector("#lt-task-ask-2");
  assert.ok(ask2Card, "orphaned sent Ask task card renders");
  assert.doesNotMatch(ask2Card.textContent, /Waiting to start/, "settled Task with deleted Run must not show Waiting to start…");
  const ask2Foot = ask2Card.querySelector(".ln-you > .ln-bd > .ln-ask-row + .ln-bubble-foot");
  assert.ok(ask2Foot, "sent Ask renders a below-bubble footer row right after .ln-ask-row");
  assert.equal(ask2Card.querySelector(".ln-said > .lp-tools"), null, "sent Ask no longer overlaps .lp-tools on top of the bubble");
  const ask2Tools = ask2Foot.querySelector(":scope > .ln-ask-tm + .lp-tools");
  assert.ok(ask2Tools, "sent Ask places timestamp immediately left of .lp-tools in the below-bubble footer");
  assert.ok(ask2Tools.querySelector("[data-act='copy-step'][data-step='ask-2']"), "sent Ask toolbar includes Copy");
  assert.ok(ask2Tools.querySelector("[data-act='line-refer'][data-step='ask-2']"), "sent Ask toolbar includes Refer");
  const delBtn = ask2Tools.querySelector("[data-act='yours-drop'][data-step='ask-2'][data-line='t-orphaned']");
  assert.ok(delBtn, "sent Ask toolbar includes Delete (yours-drop)");

  // 2. While another Run (work-1) is actively working, an orphaned trailing Ask ("test") still must NOT show "Waiting to start…",
  // and its Delete tool stays available while active ask-1's Delete tool is hidden.
  const workingOtherLine = {
    id:"t-working-other",
    slug:"t-working-other",
    title:"Working on earlier task",
    status:"working",
    running:true,
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Earlier task", when:"2026-12-12 10:00", files:[], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"active", stopOne:true, agent:"codex", now:"Working", files:[], pictures:[] },
      { id:"ask-2", kind:"ask", state:"done", text:"test", when:"2026-12-12 10:05", files:[], pictures:[] },
    ],
  };
  const uiWorking = paintLine(workingOtherLine);
  const trailingCard = uiWorking.document.querySelector("#lt-task-ask-2");
  assert.doesNotMatch(trailingCard.textContent, /Waiting to start/, "trailing Ask after deleted stopped Run does not show Waiting to start… while another Run works");
  assert.ok(trailingCard.querySelector(".ln-bubble-foot > .lp-tools [data-act='yours-drop'][data-step='ask-2']"), "orphaned trailing Ask remains deletable while earlier Run is active");
  assert.equal(uiWorking.document.querySelector("#lt-task-ask-1 .ln-bubble-foot > .lp-tools [data-act='yours-drop']"), null, "active Run's own Ask hides Delete while running");

  // 3. Genuine "Waiting to start…" still shows when a newly sent Ask is actually starting or not-started.
  const startingLine = {
    id:"t-starting",
    slug:"t-starting",
    title:"New request",
    status:"done",
    starting:true,
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Start me", when:"2026-12-12 10:06", files:[], pictures:[] },
    ],
  };
  assert.match(paintLine(startingLine).document.querySelector("#lt-task-ask-1").textContent, /Waiting to start/, "line.starting shows Waiting to start…");

  const notStartedLine = {
    id:"t-not-started",
    slug:"t-not-started",
    title:"Queued task",
    status:"not-started",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Queued ask", when:"2026-12-12 10:06", files:[], pictures:[] },
    ],
  };
  assert.match(paintLine(notStartedLine).document.querySelector("#lt-task-ask-1").textContent, /Waiting to start/, "not-started line shows Waiting to start…");

  // 4. Guards: archived, closed, readOnly, and HOSTED hide destructive tools on sent Ask bubbles.
  const archivedUi = paintLine({ ...settledLine, id:"t-arch", slug:"t-arch", archived:true });
  assert.equal(archivedUi.document.querySelector("#lt-task-ask-2 .ln-bubble-foot > .lp-tools [data-act='yours-drop']"), null, "archived Task hides Ask Delete");
  assert.equal(archivedUi.document.querySelector("#lt-task-ask-2 .ln-bubble-foot > .lp-tools [data-act='line-refer']"), null, "archived Task hides Ask Refer");

  const closedUi = paintLine({ ...settledLine, id:"t-closed", slug:"t-closed", closed:true });
  assert.equal(closedUi.document.querySelector("#lt-task-ask-2 .ln-bubble-foot > .lp-tools [data-act='yours-drop']"), null, "closed Task hides Ask Delete");
  assert.equal(closedUi.document.querySelector("#lt-task-ask-2 .ln-bubble-foot > .lp-tools [data-act='line-refer']"), null, "closed Task hides Ask Refer");

  const answeredLine = {
    ...settledLine,
    id:"t-answered",
    slug:"t-answered",
    starting:true,
    stations:[
      { id:"ask-1", kind:"ask", state:"done", answered:true, text:"Answered ask", when:"2026-12-12 10:00", files:[], pictures:[] },
    ],
  };
  assert.doesNotMatch(paintLine(answeredLine).document.querySelector("#lt-task-ask-1").textContent, /Waiting to start/, "answered Ask never shows Waiting to start…");

  const readOnlyUi = loadLineUi({ line:{ ...settledLine, id:"t-ro", slug:"t-ro" } });
  readOnlyUi.proj.readOnly = true;
  readOnlyUi.document.querySelector("#view").innerHTML = readOnlyUi.context.lineHTML(readOnlyUi.proj, readOnlyUi.S.route);
  readOnlyUi.context.paintLineLifecycle(readOnlyUi.proj, readOnlyUi.proj.lines[0]);
  assert.equal(readOnlyUi.document.querySelector("#lt-task-ask-2 .ln-bubble-foot > .lp-tools [data-act='yours-drop']"), null, "read-only project hides Ask Delete");

  const hostedUi = loadLineUi({ line:{ ...settledLine, id:"t-hosted", slug:"t-hosted" } });
  vm.runInContext("HOSTED = { read:false }", hostedUi.context);
  hostedUi.document.querySelector("#view").innerHTML = hostedUi.context.lineHTML(hostedUi.proj, hostedUi.S.route);
  hostedUi.context.paintLineLifecycle(hostedUi.proj, hostedUi.proj.lines[0]);
  assert.equal(hostedUi.document.querySelector("#lt-task-ask-2 .ln-bubble-foot > .lp-tools [data-act='yours-drop']"), null, "HOSTED hides sent Ask Delete");

  // 5. CSS styles below-bubble borderless footer for sent Asks and non-editing Notes on hover, focus, copied feedback, touch, and mobile.
  const css = lineCss();
  assert.match(css, /\.ln-bubble-foot\s*\{[^}]*display:\s*flex;\s*justify-content:\s*flex-end;/, "below-bubble footer aligns timestamp and icons to the right");
  assert.match(css, /\.ln-bubble-foot\s+\.lp-tools\s*\{[^}]*position:\s*static;[^}]*background:\s*transparent;[^}]*border:\s*0;[^}]*box-shadow:\s*none;/, "below-bubble .lp-tools is borderless with transparent background and no shadow");
  assert.match(css, /\.ln-you:not\(\.is-unsent\):hover\s+\.ln-bubble-foot\s+\.lp-tools/, "sent Ask bubble reveals below-bubble .lp-tools on hover");
  assert.match(css, /\.ln-you:not\(\.is-unsent\):focus-within\s+\.ln-bubble-foot\s+\.lp-tools/, "sent Ask bubble reveals below-bubble .lp-tools on keyboard focus");
  assert.match(css, /\.ln-note:not\(\.is-editing-row\):hover\s+\.ln-bubble-foot\s+\.lp-tools/, "non-editing Note bubble reveals below-bubble .lp-tools on hover");
  assert.match(css, /\.ln-bubble-foot\s+\.lp-tools\.is-on\s*\{[^}]*opacity:\s*1;\s*pointer-events:\s*auto;/, "copied feedback keeps below-bubble .lp-tools visible");
  assert.match(css, /\.ln-bubble-foot\s+\.lp-tool:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--lt-ac\)/, "below-bubble icon buttons keep a clear keyboard focus outline");
  assert.match(css, /@media\s*\(hover:\s*none\)[\s\S]*\.lt-feed\s+\.ln-bubble-foot\s+\.lp-tools\s*\{[^}]*display:\s*flex;\s*opacity:\s*1;/, "touch devices keep below-bubble tools visible");
  assert.match(css, /@media\s*\(max-width:\s*600px\)[\s\S]*\.lt-feed\s+\.ln-bubble-foot\s+\.lp-tools\s*\{[^}]*display:\s*flex;\s*opacity:\s*1;/, "mobile layout keeps below-bubble tools visible");
});

test("Ask bubble Copy includes its steers in order and leaves other Asks out", async () => {
  const img = "files/steer/shot.png";
  const line = {
    id:"steer", slug:"steer", title:"Copy a steered Ask", status:"working", running:true, runStep:"work-1", runAgent:"codex",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"First request" },
      { id:"work-1", kind:"work", state:"active", agent:"codex", now:"Working…", pictures:[], files:[] },
      { id:"ask-2", kind:"ask", state:"done", workId:"work-1", text:"First addition", files:[{ path:img, name:"shot.png", image:true }] },
      { id:"ask-3", kind:"ask", state:"done", steerWork:"work-1", text:"Second addition\nwith another line", files:[{ path:img, name:"shot.png", image:true }] },
      { id:"ask-4", kind:"ask", state:"done", text:"Separate request" },
    ],
  };
  const ui = loadLineUi({ line, files:[{ path:img, size:1000, mtime:1 }] });
  let copied;
  ui.context.copyText = async text => { copied = text; };
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, line);
  const bubble = ui.document.querySelector("#lt-task-ask-1 .ln-you");
  assert.equal(bubble.querySelectorAll(".lt-added").length, 2);
  await ui.ACT["copy-step"](bubble.querySelector(".ln-bubble-foot [data-act='copy-step']"));
  const expected = "First request\n\nFirst addition\n\nSecond addition\nwith another line\n\nAttached:\n" + img;
  assert.equal(copied, expected);
  await ui.ACT["copy-step"](ui.document.querySelector("#lpThread #item-ask-1 [data-act='copy-step']"));
  assert.equal(copied, "First request", "the individual step in the raw thread still copies only itself");
});

test("standalone Canvas cards show below-card hover footer like Notes, and Ask/Canvas/Note copy removes the paperclip button and copies images inline", async () => {
  const imgRel = "files/cv/shot.png";
  const drawRel = "files/cv/drawing-1.png";
  const notePicRel = "files/cv/note-pic.png";
  const line = {
    id:"cv",
    slug:"cv",
    title:"Canvas & inline copy",
    status:"done",
    topicPath:"lines/cv.md",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"See attached image", when:"2026-12-13 04:05", files:[{ path:imgRel, name:"shot.png", image:true }], pictures:[] },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:true, agent:"codex", out:"Reviewed the shot.", files:[], pictures:[] },
      { id:"ask-2", kind:"ask", state:"done", text:"", when:"2026-12-13 04:06", files:[{ path:imgRel, name:"shot.png", image:true }], pictures:[] },
      { id:"note-1", kind:"note", state:"done", text:"Note with pic", when:"2026-12-13 04:07", files:[{ path:notePicRel, name:"note-pic.png", image:true }], pictures:[] },
      { id:"note-2", kind:"note", state:"done", text:"Plain note", when:"2026-12-13 04:08", files:[], pictures:[] },
      { id:"canvas-1", kind:"canvas", state:"done", text:"Sketch caption", when:"2026-12-13 04:09", files:[], pictures:[{ title:"Drawing", path:drawRel }] },
      { id:"canvas-2", kind:"canvas", state:"done", text:"", when:"2026-12-13 04:10", files:[], pictures:[{ title:"Drawing 2", path:drawRel }] },
    ],
  };
  const files = [
    { path:imgRel, size:1234, mtime:1 },
    { path:drawRel, size:2345, mtime:2 },
    { path:notePicRel, size:3456, mtime:3 },
  ];
  const ui = loadLineUi({ line, files, thisComputer:true });
  ui.proj.vault = { path:"/Users/demo/PenEcho" };
  ui.context.navigator = { platform:"MacIntel" };
  const copied = [];
  ui.context.copyText = async (text, ok) => { copied.push({ text, ok }); ui.toasts.push(ok); return true; };
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, ui.proj.lines[0]);

  // 1. Sent Ask bubbles on macOS never render the paperclip copy-files button; single Copy button remains even for image-only Asks.
  const ask1Foot = ui.document.querySelector("#lt-task-ask-1 .ln-bubble-foot");
  assert.ok(ask1Foot.querySelector("[data-act='copy-step'][data-step='ask-1']"), "text+image Ask renders Copy button");
  assert.equal(ask1Foot.querySelector("[data-act='copy-files']"), null, "text+image Ask omits paperclip copy-files button on Mac");
  const ask2Foot = ui.document.querySelector("#lt-task-ask-2 .ln-bubble-foot");
  assert.ok(ask2Foot.querySelector("[data-act='copy-step'][data-step='ask-2']"), "image-only Ask still renders Copy button");
  assert.equal(ask2Foot.querySelector("[data-act='copy-files']"), null, "image-only Ask omits paperclip copy-files button on Mac");

  // 2. Standalone Canvas card moves timestamp + borderless tools into .ln-bubble-foot below .lp-drawing.
  const canvases = [...ui.document.querySelectorAll("#lpTasks .lt-turn-canvas .ln-canvas")];
  assert.equal(canvases.length, 2, "both standalone Canvas cards render inside .ln-canvas");
  const cv1 = canvases[0];
  assert.equal(cv1.querySelector(".lp-drawing > .lp-tools"), null, "feed Canvas moves .lp-tools out of .lp-drawing");
  const cv1Foot = cv1.querySelector(":scope > .ln-bd > .lp-drawing + .ln-bubble-foot");
  assert.ok(cv1Foot, "feed Canvas renders .ln-bubble-foot directly below .lp-drawing");
  assert.equal(cv1Foot.querySelector(":scope > .ln-canvas-tm").textContent, "2026-12-13 04:09", "Canvas timestamp sits left of icons in .ln-bubble-foot");
  assert.ok(cv1Foot.querySelector(":scope > .ln-canvas-tm + .lp-tools [data-act='copy-step'][data-step='canvas-1']"), "Canvas footer includes Copy");
  assert.equal(cv1Foot.querySelector("[data-act='copy-files']"), null, "Canvas footer omits paperclip copy-files button");
  assert.ok(cv1Foot.querySelector("[data-act='line-refer'][data-step='canvas-1']"), "Canvas footer includes Refer");
  assert.ok(cv1Foot.querySelector("[data-act='yours-drop'][data-step='canvas-1']"), "Canvas footer includes Delete");

  // Legacy canvasItem without omitTools keeps .lp-tools inside .lp-drawing untouched.
  const legacyCanvasHtml = ui.context.canvasItem(ui.proj, ui.proj.lines[0], ui.proj.lines[0].stations.find(s => s.id === "canvas-1"));
  assert.match(legacyCanvasHtml, /class="lp-tools /, "legacy canvasItem keeps .lp-tools inside .lp-drawing");

  // 3. Clicking Copy copies images inline as Attached: paths on Mac (no split-paste toast, S.copied cleared).
  await ui.ACT["copy-step"](ask1Foot.querySelector("[data-act='copy-step']"));
  assert.equal(copied.at(-1).text, "See attached image\n\nAttached:\n/Users/demo/PenEcho/files/cv/shot.png");
  assert.equal(copied.at(-1).ok, "Copied");
  assert.equal(ui.S.copied, null, "Ask inline copy does not pin S.copied open");

  await ui.ACT["copy-step"](ask2Foot.querySelector("[data-act='copy-step']"));
  assert.equal(copied.at(-1).text, "Attached:\n/Users/demo/PenEcho/files/cv/shot.png");
  assert.equal(copied.at(-1).ok, "Copied");

  await ui.ACT["copy-step"](cv1Foot.querySelector("[data-act='copy-step']"));
  assert.equal(copied.at(-1).text, "Sketch caption\n\nAttached:\n/Users/demo/PenEcho/files/cv/drawing-1.png");
  assert.equal(copied.at(-1).ok, "Copied");
  assert.equal(ui.S.copied, null, "Canvas inline copy does not pin S.copied open");

  const cv2Copy = canvases[1].querySelector(".ln-bubble-foot [data-act='copy-step']");
  await ui.ACT["copy-step"](cv2Copy);
  assert.equal(copied.at(-1).text, "Attached:\n/Users/demo/PenEcho/files/cv/drawing-1.png");

  const note1Copy = ui.document.querySelector(".ln-note .ln-bubble-foot [data-act='note-copy'][data-step='note-1']");
  await ui.ACT["note-copy"](note1Copy);
  assert.equal(copied.at(-1).text, "Note with pic\n\nAttached:\n/Users/demo/PenEcho/files/cv/note-pic.png");

  const note2Copy = ui.document.querySelector(".ln-note .ln-bubble-foot [data-act='note-copy'][data-step='note-2']");
  await ui.ACT["note-copy"](note2Copy);
  assert.equal(copied.at(-1).text, "Plain note");

  // 4. Read-only / archived guards on Canvas tools.
  const roUi = loadLineUi({ line:{ ...line, id:"cv-ro", slug:"cv-ro", archived:true }, files });
  roUi.proj.readOnly = true;
  roUi.document.querySelector("#view").innerHTML = roUi.context.lineHTML(roUi.proj, roUi.S.route);
  roUi.context.paintLineLifecycle(roUi.proj, roUi.proj.lines[0]);
  const roCvFoot = roUi.document.querySelector("#lpTasks .lt-turn-canvas .ln-bubble-foot");
  assert.ok(roCvFoot.querySelector("[data-act='copy-step']"), "read-only archived Canvas keeps Copy");
  assert.equal(roCvFoot.querySelector("[data-act='line-refer']"), null, "read-only archived Canvas hides Refer");
  assert.equal(roCvFoot.querySelector("[data-act='yours-drop']"), null, "read-only archived Canvas hides Delete");

  // 5. CSS reveals Canvas below-card footer on hover, keyboard focus, copied feedback, touch, and mobile.
  const css = lineCss();
  assert.match(css, /\.ln-canvas:hover\s+\.ln-canvas-tm[^{]*\{[^}]*opacity:\s*1/, "Canvas reveals timestamp on hover");
  assert.match(css, /\.ln-canvas:hover\s+\.ln-bubble-foot\s+\.lp-tools[^{]*\{[^}]*opacity:\s*1;\s*pointer-events:\s*auto;/, "Canvas reveals below-card tools on hover");
  assert.match(css, /\.ln-canvas:focus-within\s+\.ln-bubble-foot\s+\.lp-tools/, "Canvas reveals below-card tools on keyboard focus");
  assert.match(css, /\.ln-canvas:has\(\.ln-bubble-foot\s+\.lp-tool:focus-visible\)\s+\.lp-drawing/, "Canvas highlights card when tool button has keyboard focus");
  assert.match(css, /@media\s*\(hover:\s*none\)[\s\S]*\.ln-canvas-tm/, "touch devices keep Canvas timestamp visible");
  assert.match(css, /@media\s*\(max-width:\s*600px\)[\s\S]*\.ln-canvas-tm/, "mobile layout keeps Canvas timestamp visible");
});

// ---------- A review the person asked for is its own Run, not a step of the Work it reviewed ----------
const reviewedLine = (info, { reviewing = false, stopped = false } = {}) => ({ id:"rv", slug:"rv", title:"Review", status:"done", stations:[
  { id:"ask-1", kind:"ask", state:"done", text:"Kill the stuck helpers", files:[], pictures:[] },
  { id:"work-2", kind:"work", label:"Work 2", state:"done", reviewed:true, agent:"antigravity", out:"Fixed it.", took:"14 min", pictures:[], files:[] },
  { id:"work-2--review", kind:"orch-review", isOrchReview:true, workId:"work-2", workLabel:"Work 2", label:"Orchestrator review", agent:"claude",
    state:reviewing ? "active" : stopped ? "off" : "done", ...(stopped ? { off:"stopped" } : {}),
    reviewing, review:reviewing || stopped ? null : info, reviewPending:reviewing ? info : null, reviewStopped:stopped ? info : null,
    took:"3 min", out:"", files:[], pictures:[], refers:[] },
  { id:"ask-3", kind:"ask", state:"done", text:"Now fix the race", files:[], pictures:[] },
  { id:"work-3", kind:"work", label:"Work 3", state:"done", reviewed:true, agent:"claude", out:"Fixed the race.", pictures:[], files:[] },
] });
const manualInfo = { by:"Claude Code", agent:"claude", mode:"user", manual:true, why:"Selected by you to review this Work.", verdict:"caveats", outcome:4.5, verification:4, safety:4, score:4.3, note:"Run 2 killed the three processes.", at:"2026-12-13T12:15:00Z" };

test("a review the person asked for is its own Run after the Work it reviewed, and opens the review panel", () => {
  const line = reviewedLine(manualInfo);
  const ui = paintLine(line);
  const { tasks, entries } = ui.context.groupLineTasks(ui.proj, line);
  assert.deepEqual(Array.from(tasks[0].runs, r => r.s.id), ["work-2"], "the review is not folded into Work 2's steps");
  assert.deepEqual(Array.from(entries, e => e.type === "task" ? e.task.id : e.s.id), ["ask-1", "work-2--review", "ask-3"], "it sits after the reviewed Work, before the next request");
  const card = ui.document.querySelector("#lpTasks .lt-standalone .lp-orch-review");
  assert.ok(card, "the review has its own card on the Task page");
  assert.equal(card.dataset.act, "line-work");
  assert.equal(card.dataset.step, "work-2--review");
  assert.match(card.textContent, /Orchestrator review/);
  assert.match(card.textContent, /of Work 2/);
  assert.doesNotMatch(ui.document.querySelector("#lt-task-ask-1").textContent, /Auto review/, "no Auto review step row under Work 2");
});

test("a manual review that is still running or was stopped shows that on its own card", () => {
  const live = paintLine(reviewedLine({ ...manualInfo, startedAt:"2026-12-13T12:12:00Z" }, { reviewing:true }));
  const liveCard = live.document.querySelector("#lpTasks .lp-orch-review.is-reviewing");
  assert.ok(liveCard, "a running review is its own card");
  assert.match(liveCard.textContent, /Reviewing…/);
  const stopped = paintLine(reviewedLine({ ...manualInfo, stopWhy:"stopped", reason:"Stopped by you", stoppedAt:"2026-12-13T12:13:00Z" }, { stopped:true }));
  assert.ok(stopped.document.querySelector("#lpTasks .lp-orch-review.is-off"), "a stopped review is its own card");
});

test("an auto review stays a step of the Work it reviewed", () => {
  const auto = { ...manualInfo, mode:"auto", why:"" };
  delete auto.manual;
  const line = reviewedLine(auto);
  const ui = paintLine(line);
  const { tasks, entries } = ui.context.groupLineTasks(ui.proj, line);
  assert.deepEqual(Array.from(tasks[0].runs, r => r.s.id), ["work-2", "work-2--review"]);
  assert.ok(!entries.some(e => e.type === "standalone"));
  assert.equal(ui.document.querySelector("#lpTasks .lp-orch-review"), null);
});

test("clicking Mark reviewed on a Task with unreviewed Subtasks asks whether to mark Subtasks too", async () => {
  const subUnrev = {
    id:"sub-unrev", slug:"sub-unrev", code:"PE-3002", title:"Subtask A", status:"done",
    orchestratedBy:"PE-3001", topicPath:"lines/sub-unrev.md",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Sub ask" },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:false, agent:"claude", out:"Sub done." },
    ],
  };
  const parent = {
    id:"par-unrev", slug:"par-unrev", code:"PE-3001", title:"Parent Task", status:"done", orchestratorRef:"PE-3001",
    topicPath:"lines/par-unrev.md",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Parent ask" },
      { id:"work-1", kind:"work", label:"Work 1", state:"done", reviewed:false, agent:"claude", out:"Parent done." },
    ],
  };

  let subs = [subUnrev];
  const ui = loadLineUi({ line:parent });
  ui.proj.lines = [parent, subUnrev];
  const LS = ui.context.LINE_STATUS;
  Object.assign(ui.context, {
    STATE_TEXT:{ done:"Done", ready:"Done", reviewed:"Reviewed", working:"Working" },
    closeMenu:() => {},
    settleEnd:() => {},
    invalidateStateReads:() => {},
    loadState:async () => {},
    clamp:(v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    allLines:p => p?.lines || [],
    subLinesOf:() => subs,
    lineWorking:LS.lineWorking,
    canMarkReviewed:LS.canMarkReviewed,
    canReview:LS.canReview,
    lineNeedsYou:LS.lineNeedsYou,
    orchAnswers:LS.orchAnswers,
    orchOwned:LS.orchOwned,
    isTodo:LS.isTodo,
    lineState:LS.lineState,
    workRunning:LS.workRunning,
    toReview:LS.toReview,
    lineReviewed:LS.lineReviewed,
    isWork:LS.isWork,
    isEnd:LS.isEnd,
  });

  // 1. Clicking primary Mark reviewed button opens the scope popover with This Task + Subtasks selected, without calling /review-all yet.
  const wrap = ui.document.createElement("div");
  wrap.innerHTML = ui.context.lineReviewAllHTML(ui.proj, parent);
  const primaryBtn = wrap.querySelector("[data-act='all-reviewed']");
  assert.ok(primaryBtn, "primary Mark reviewed button renders");
  assert.equal(primaryBtn.getAttribute("aria-haspopup"), "dialog");
  await ui.ACT["all-reviewed"](primaryBtn);
  const pop = ui.document.querySelector("#lpReviewPop");
  assert.ok(pop, "clicking Mark reviewed opens the review-tree scope popover when Subtasks can be marked");
  assert.match(pop.textContent, /This Task only/);
  assert.match(pop.textContent, /This Task \+ Subtasks/);
  assert.equal(pop.querySelector("input[name='lpReviewScope'][value='tree']")?.hasAttribute("checked"), true);
  assert.equal(ui.calls.filter(c => c.url.endsWith("/review-all")).length, 0, "does not bypass prompt to call /review-all");

  // 2. Once all Subtasks are already reviewed, clicking Mark reviewed marks the parent directly without opening the popover.
  pop.querySelector("[data-rp-close]").click();
  assert.equal(ui.document.querySelector("#lpReviewPop"), null);
  subUnrev.stations[1].reviewed = true;
  await ui.ACT["all-reviewed"](primaryBtn);
  assert.equal(ui.document.querySelector("#lpReviewPop"), null, "no popover when no Subtasks need review");
  assert.equal(ui.calls.filter(c => c.url.endsWith("/review-all")).length, 1, "calls /review-all directly when no Subtasks need review");
});

test("waiting Run with a saved result and Grill question keeps its clickable header, inline No workflow switcher, full result, and design previews above the question", async () => {
  const wfOpts = {
    WF:{
      loaded:true,
      canRun:true,
      list:[{ id:"ui-design", name:"UI design", description:"Design options." }],
      rules:{ enabled:true, showSteps:true, showHelpers:true, allowChange:true },
    },
  };
  const slug = "bot-chat-redesign-wait";
  const pageFiles = [
    { path:`files/${slug}/design-a.html`, kind:"page", title:"Design A — Calm Studio" },
    { path:`files/${slug}/design-b.html`, kind:"page", title:"Design B — Crisp Messenger" },
    { path:`files/${slug}/design-c.html`, kind:"page", title:"Design C — Focus Command" },
  ];
  const outputs = pageFiles.map(f => ({ kind:"page", path:f.path, title:f.title }));
  const fullResult = [
    "Fixed Bot chat image previews and created 3 interactive redesign prototypes.",
    "",
    "### Three redesigns to choose from",
    `- [Design A — Calm Studio](../../files/${slug}/design-a.html)`,
    `- [Design B — Crisp Messenger](../../files/${slug}/design-b.html)`,
    `- [Design C — Focus Command](../../files/${slug}/design-c.html)`,
  ].join("\n");
  const question = {
    id:"q-design",
    text:"Which Bot chatting page redesign should we build?",
    options:["Design A — Calm Studio (Recommended)", "Design B — Crisp Messenger", "Design C — Focus Command"],
    from:"antigravity",
  };

  // 1) Direct single waiting Run with fullOut, 3 prototype outputs, Grill question, and workflowNone.
  const waitingLine = {
    id:slug, slug, title:"Bot image previews and chat redesign", status:"waiting",
    workflowNone:{ workId:"work-1", by:"agent", prevWorkflowId:"" },
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Give me 3 new designs to choose from", files:[], pictures:[] },
      {
        id:"work-1", kind:"work", label:"Work 1", state:"wait", agent:"antigravity",
        savedAgent:"Antigravity · gemini-4-neon · medium effort", took:"9 min",
        out:"Fixed Bot chat image previews and created 3 interactive redesign prototypes.",
        fullOut:fullResult, detail:`works/${slug}/work-1.md`,
        outputs, files:[], pictures:[], questionRev:"r1", questions:[question],
      },
    ],
  };
  const ui = loadLineUi({ line:waitingLine, files:pageFiles });
  Object.assign(ui.context, wfOpts);
  ui.document.querySelector("#view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.paintLineLifecycle(ui.proj, waitingLine);

  const body = ui.document.querySelector("#lt-task-ask-1 .lt-body");
  const head = body.querySelector(".lt-jhead.is-direct");
  const headBtn = head?.querySelector("button.lt-jhead-l.lt-jhead-hit[data-act='line-work'][data-step='work-1']");
  const res = body.querySelector(".lt-res[data-step='work-1']");
  const qNode = body.querySelector(".ln-q.is-need[data-step='work-1']");
  assert.ok(headBtn, "waiting direct Run keeps a clickable attribution header to open Run details");
  assert.match(headBtn.textContent, /Antigravity/);
  assert.equal(body.querySelectorAll(".wf-strip").length, 1, "exactly one No workflow switcher");
  assert.equal(body.querySelector(":scope > .wf-strip"), null, "No workflow switcher does not float orphaned above the card");
  assert.ok(head.querySelector(".lt-jhead-r .wf-strip.is-inline"), "No workflow switcher sits inline inside .lt-jhead-r");
  assert.ok(res, "waiting Run renders its saved result block");
  assert.match(res.textContent, /Fixed Bot chat image previews/);
  const previews = [...res.querySelectorAll(".lt-page-strip .lt-page-box [data-act='open-page']")].map(el => el.dataset.path);
  assert.deepEqual(previews, pageFiles.map(f => f.path), "all 3 design prototype preview cards render");
  assert.ok(qNode && qNode.querySelector(".q-block p"), "Grill question still renders");
  const kids = [...body.children];
  assert.ok(kids.indexOf(head) < kids.indexOf(res) && kids.indexOf(res) < kids.indexOf(qNode), "DOM order is Run header -> Result/previews -> Question");

  const picked = [];
  ui.context.pickStep = (_l, s) => picked.push(s.id);
  ui.ACT["line-work"](headBtn);
  assert.deepEqual(picked, ["work-1"], "clicking the waiting Run header opens work-1 details");

  // 2) Waiting Run without fullOut yet: loadTaskDocs fetches its detail file and renders the full result.
  const fetched = [];
  let resolveDoc;
  const unhydrated = {
    ...waitingLine, id:"wait-lazy", slug:"wait-lazy",
    stations:[
      waitingLine.stations[0],
      { ...waitingLine.stations[1], fullOut:"", detail:"works/wait-lazy/work-1.md", endedAt:Date.now(), outputs:[] },
    ],
  };
  const uiLazy = loadLineUi({ line:unhydrated });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/markdown.js"), uiLazy.context, { filename:"markdown.js" });
  Object.assign(uiLazy.context, wfOpts, {
    loadDoc:(_p, rel) => { fetched.push(rel); return new Promise(r => { resolveDoc = r; }); },
  });
  uiLazy.document.querySelector("#view").innerHTML = uiLazy.context.lineHTML(uiLazy.proj, uiLazy.S.route);
  uiLazy.context.paintLineLifecycle(uiLazy.proj, unhydrated);
  assert.deepEqual(fetched, ["works/wait-lazy/work-1.md"], "loadTaskDocs fetches detail doc for a waiting Run with saved output");
  resolveDoc({ md:"---\nstep: Work 1\n---\n\n## Result\n\nFull lazy summary.\n\n### Details\n\nExtra prototype notes.\n" });
  await new Promise(r => setTimeout(r, 0));
  const lazyText = uiLazy.document.querySelector("#lt-task-ask-1 .lt-res")?.textContent || "";
  assert.match(lazyText, /Full lazy summary\./, "waiting result updates to resolved detail summary");
  assert.match(lazyText, /Extra prototype notes\./, "full waiting result markdown paints once detail doc resolves");

  // 3) Waiting Run without a real result (empty, placeholder, duplicate-only question, or live tool prompt):
  //    keeps clickable header + inline No workflow switcher, without a bogus .lt-res.
  for (const [label, over] of [
    ["empty", { out:"", fullOut:"", outputs:[] }],
    ["placeholder", { out:"Waiting for your answer.", fullOut:"", outputs:[] }],
    ["duplicate question", { out:question.text, fullOut:question.text, outputs:[] }],
    ["tool prompt", { out:"Substantive text", fullOut:"Substantive text", asked:true, asking:{ kind:"tool", answerable:true, id:"req-9", launchId:"l-9", step:"work-1", agent:"antigravity", questions:[{ id:"t1", text:"Run build?", options:["Yes", "No"] }] }, questions:[] }],
  ]) {
    const emptyLine = {
      id:`wait-${label}`, slug:`wait-${label}`, status:"waiting",
      workflowNone:{ workId:"work-1", by:"agent", prevWorkflowId:"" },
      stations:[
        waitingLine.stations[0],
        { ...waitingLine.stations[1], detail:"", ...over },
      ],
    };
    const uiEmpty = paintLine(emptyLine, wfOpts);
    assert.ok(uiEmpty.document.querySelector("#lt-task-ask-1 .lt-jhead.is-direct button[data-act='line-work'][data-step='work-1']"), `${label}: clickable Run header stays present`);
    assert.equal(uiEmpty.document.querySelectorAll("#lt-task-ask-1 .wf-strip").length, 1, `${label}: single No workflow switcher`);
    assert.ok(uiEmpty.document.querySelector("#lt-task-ask-1 .lt-jhead-r .wf-strip.is-inline"), `${label}: No workflow switcher stays inline`);
    assert.equal(uiEmpty.document.querySelector("#lt-task-ask-1 .lt-res"), null, `${label}: no bogus result block`);
  }

  // 4) Direct multi-run task and done-with-open-question task both place .lt-res before .ln-q.
  const multiLine = {
    id:"wait-multi", slug:slug, status:"waiting",
    workflowNone:{ workId:"work-2", by:"agent", prevWorkflowId:"" },
    stations:[
      waitingLine.stations[0],
      { id:"work-1", kind:"work", label:"Work 1", state:"off", off:"stopped", agent:"claude", out:"", files:[], pictures:[] },
      { ...waitingLine.stations[1], id:"work-2", label:"Work 2" },
    ],
  };
  const uiMulti = loadLineUi({ line:multiLine, files:pageFiles });
  Object.assign(uiMulti.context, wfOpts);
  uiMulti.document.querySelector("#view").innerHTML = uiMulti.context.lineHTML(uiMulti.proj, uiMulti.S.route);
  uiMulti.context.paintLineLifecycle(uiMulti.proj, multiLine);
  const multiKids = [...uiMulti.document.querySelector("#lt-task-ask-1 .lt-body").children];
  assert.ok(uiMulti.document.querySelector("#lt-task-ask-1 .ln-run [data-act='line-work'][data-step='work-2']"), "multi-run keeps clickable row for waiting Run");
  assert.ok(multiKids.indexOf(uiMulti.document.querySelector("#lt-task-ask-1 .lt-res[data-step='work-2']")) < multiKids.indexOf(uiMulti.document.querySelector("#lt-task-ask-1 .ln-q[data-step='work-2']")), "multi-run shows result before question");

  const doneWithQ = {
    ...waitingLine, id:"done-with-q", status:"waiting",
    stations:[waitingLine.stations[0], { ...waitingLine.stations[1], state:"done" }],
  };
  const uiDoneQ = loadLineUi({ line:doneWithQ, files:pageFiles });
  Object.assign(uiDoneQ.context, wfOpts);
  uiDoneQ.document.querySelector("#view").innerHTML = uiDoneQ.context.lineHTML(uiDoneQ.proj, uiDoneQ.S.route);
  uiDoneQ.context.paintLineLifecycle(uiDoneQ.proj, doneWithQ);
  const doneKids = [...uiDoneQ.document.querySelector("#lt-task-ask-1 .lt-body").children];
  assert.ok(doneKids[0].classList.contains("lt-jhead") && doneKids.indexOf(uiDoneQ.document.querySelector("#lt-task-ask-1 .lt-res")) < doneKids.indexOf(uiDoneQ.document.querySelector("#lt-task-ask-1 .ln-q")), "done Run with open question keeps header -> result -> question order");

  // 5) Workflow step waiting on a Grill question surfaces its result and prototypes before the inline question.
  const wfWaitLine = {
    id:"wf-wait-q", slug:slug, status:"waiting",
    workflow:{
      id:"ui-design", name:"UI design", state:"waiting", run:"r1",
      steps:[
        { id:"design", name:"Design", state:"running", workId:"work-1", agent:"antigravity", agentId:"antigravity" },
        { id:"build", name:"Build", state:"next" },
      ],
    },
    stations:[waitingLine.stations[0], waitingLine.stations[1]],
  };
  const uiWf = loadLineUi({ line:wfWaitLine, files:pageFiles });
  Object.assign(uiWf.context, wfOpts);
  uiWf.document.querySelector("#view").innerHTML = uiWf.context.lineHTML(uiWf.proj, uiWf.S.route);
  uiWf.context.paintLineLifecycle(uiWf.proj, wfWaitLine);
  const stepRow = uiWf.document.querySelector("#lt-task-ask-1 .wf-step-row[data-wf-step='design']");
  const stepExtra = stepRow?.querySelector(".lt-lrow-extra");
  const stepKids = stepExtra ? [...stepExtra.children] : [];
  assert.ok(stepRow?.querySelector("button.lt-lrow-hit[data-act='line-work'][data-step='work-1']"), "waiting workflow step stays clickable");
  assert.equal(stepExtra?.querySelectorAll(".lt-page-strip .lt-page-box [data-act='open-page']").length, 3, "waiting workflow step renders all 3 design prototype cards");
  assert.ok(stepKids.indexOf(stepExtra.querySelector(".lt-res")) < stepKids.indexOf(stepExtra.querySelector(".lt-inline-q")), "waiting workflow step shows result before its inline question");
});
