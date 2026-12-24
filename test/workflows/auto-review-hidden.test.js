"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const OrchReview = require("../../modules/orchestration/orch-review.js");

function reviewsWith(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-auto-review-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const settingsFile = path.join(dir, "settings.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ review:true, reviewer:"b", seen:false }));
  const project = { id:"project", name:"Test project", docsPath:dir };
  const work = { id:"work-1", kind:"work", state:"done", agent:"codex", savedAgentId:"a", took:"1s" };
  const line = { id:"line", stations:[{ id:"ask-1", kind:"ask" }, work] };
  const records = [];
  const presets = [
    { id:"a", name:"Agent A", agent:"codex", available:true, answers:true },
    { id:"b", name:"Agent B", agent:"claude", available:true },
  ];
  const runner = t.mock.fn(async () => JSON.stringify({ verdict:"ready", outcome:5, note:"Checked the Work." }));
  const reviews = OrchReview.createOrchReview({
    service:{ presets:{ list:() => ({ presets }) }, agents:{ command:() => ({}) } },
    dir, prices:() => [], writePrices() {}, record:entry => records.push(entry), recordOf:() => null,
    lineOf:() => line, isOrchestrator:() => true,
    isWork:station => station.kind === "work", eligibleAgents:() => presets, rank:() => new Map(),
    writeAtomic:(file, text) => fs.writeFileSync(file, text),
    readJson:(file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } },
  });
  reviews.use({ run:runner });
  return { reviews, project, line, work, runner, records, settingsFile };
}

test("legacy auto-review settings cannot restore a Line completion trigger", t => {
  const { reviews, project, line, runner, settingsFile } = reviewsWith(t);
  const settings = reviews.setSettings({ review:false, reader:"a" });
  assert.equal(reviews.lineFinished, undefined, "the completion hook is absent");
  assert.equal(OrchReview.AUTO_REVIEW, undefined);
  assert.equal(reviews.lineFinished?.(project, line.id), undefined);
  assert.equal(runner.mock.callCount(), 0);
  assert.equal(settings.review, undefined);
  assert.equal(settings.autoReviewHidden, undefined);
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).review, true, "legacy writes are ignored");
  assert.equal(settings.reader, undefined, "legacy Default agent (reader) setting is ignored");
  assert.equal(settings.reviewer, "b");
});

test("the finished Work's Review button starts a manual review and records its result", async t => {
  const { reviews, project, line, work, runner, records } = reviewsWith(t);
  const c = panel(reviews.settings());
  const request = t.mock.fn((url, options) => reviews.requestReview(project, options.body));
  Object.assign(c, {
    api:request, project:() => project, lineById:() => line,
    stationById:(l, id) => l.stations.find(s => s.id === id), stepLabel:s => s.id,
    renderLine:line, renderWork:work, refreshAfterChange() {},
  });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), c, { filename:"line.js" });
  vm.runInContext("refreshLine = () => {};", c);
  const card = c.document.createElement("article");
  card.innerHTML = vm.runInContext("workReviewButtonHTML(project(), renderLine, renderWork, { compact:true })", c);
  const review = card.querySelector('[data-act="work-review"]');
  assert.match(review?.textContent || "", /Review.*Agent B/s);
  assert.equal(card.querySelector('[data-act="work-review-pick"]')?.getAttribute("aria-label"), "Choose reviewer");
  c.ACT["work-review"](review);
  assert.equal(request.mock.callCount(), 1);
  const [{ arguments:[url, options], result:pending }] = request.mock.calls;
  assert.equal(url, "/api/lines/projects/project/orchestrator/review");
  assert.equal(options.method, "POST");
  assert.deepEqual({ ...options.body }, { line:line.id, work:work.id, reviewer:"b" });
  assert.equal(pending.step, "work-1--review");
  assert.equal(pending.reviewPending.manual, true);
  assert.equal(pending.reviewPending.presetId, "b");
  assert.deepEqual(pending.recentReviewers, ["b"]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runner.mock.callCount(), 1);
  assert.equal(records[0]?.work, work.id);
  assert.equal(records[0]?.review?.manual, true);
  assert.equal(records[0]?.score, 5);
  assert.equal(reviews.isReviewing(project, line.id, work.id), false);
});

// ---------- The settings panel beside the Orchestrator box ----------
function panel(settings) {
  const { document, window } = parseHTML('<html><body><div id="orchGearSlot"></div><div id="orchHint"></div><div id="orchSetPanel" hidden></div></body></html>');
  // The same page scripts the Orchestrator page loads before its own (as test/orchestration/lines-orchestrator.test.js does).
  const c = vm.createContext({
    document, window, console, crypto:require("node:crypto").webcrypto, ACT:{}, HOSTED:false,
    S:{ comp:{}, route:{ view:"orchestrator" }, presets:{ default:"a", presets:[{ id:"a", name:"Agent A", agent:"a", available:true }] } },
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {}, length:0, key:() => null },
    sessionStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    $:(s, r = document) => r.querySelector(s), $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch])),
    EMBED:false, ICONS:{}, navigator:{ platform:"Mac" }, addEventListener() {}, getComputedStyle:() => ({ lineHeight:"22", paddingTop:"4", paddingBottom:"4" }),
    ic:() => "", av:() => "", fmtSize:n => `${n} B`, FILE_ICON:() => "file", uid:p => `${p}1`, URL:{ createObjectURL:() => "blob:x" },
    can:() => true, project:() => ({ id:"project" }), pathFor:id => `/api/lines/projects/${id}`, api:() => new Promise(() => {}),
    toast() {}, go() {}, openMenu() {}, agentInfo:id => ({ name:id, mono:"AA", color:"#123456" }),
    LINE_STATUS:require("../../packages/shared/line-status.js"), allLines:() => [], lineById:() => null, shownState:() => "done", STATE_TEXT:{}, plainOut:String,
    queueMicrotask:fn => fn(),
  });
  for (const file of ["composer.js", "make.js", "work-pricing.js", "work-times.js", "stats.js"]) vm.runInContext(require("../helpers/source.js").page(file), c);
  Object.assign(c, { WORK_PRICING:window.WORK_PRICING, computeProjectStats:window.computeProjectStats, agentShareHTML:window.agentShareHTML, projectAgentShareHTML:window.projectAgentShareHTML });
  for (const file of ["orchestrator.js", "prices.js", "settings.js"]) vm.runInContext(require("../helpers/source.js").page(file), c, { filename:file });
  vm.runInContext(`ORCHSET.data = ${JSON.stringify(settings)};`, c);
  return c;
}

const reader = { id:"a", name:"Agent A", agent:"codex" };
const reviewer = { id:"b", name:"Agent B", agent:"claude" };
const legacySettings = { review:true, reviewer:"b", reviewers:[reader, reviewer], reader:"a", readers:[reader], agents:2, seen:false, sync:null };

test("the settings gear opens a panel with ratings controls and no Default agent or review controls", () => {
  const c = panel(legacySettings);
  const gear = c.document.querySelector("#orchGearSlot");
  gear.innerHTML = vm.runInContext("orchGearHTML()", c);
  c.ACT["orch-settings"]();
  const settings = c.document.querySelector("#orchSetPanel");
  assert.equal(settings.hidden, false);
  assert.equal(settings.querySelector("#orchSetReader"), null, "Default agent selector is removed");
  assert.doesNotMatch(settings.textContent, /Default agent/);
  assert.match(settings.textContent, /Starting ratings/);
  assert.equal(Boolean(settings.querySelector("#orchSetReview, #orchSetReviewer")), false);
  assert.doesNotMatch(settings.textContent, /Review first jobs|Reviewer/);
  assert.equal(vm.runInContext("orchHintHTML()", c), "");
  assert.equal(Boolean(gear.querySelector(".orch-gear-dot")), false);
});

test("Settings → Autopilot has ratings and workflow routing controls and no Default agent or Reviewer selector", () => {
  const c = panel(legacySettings);
  const settings = c.document.createElement("div");
  settings.innerHTML = vm.runInContext("autopilotSettingsHTML()", c);
  assert.equal(settings.querySelector("#apSetReader"), null, "Default agent selector is removed");
  assert.doesNotMatch(settings.textContent, /Default agent/);
  assert.match(settings.textContent, /Starting ratings/);
  assert.match(settings.textContent, /Open Models/);
  assert.equal(Boolean(settings.querySelector("#apSetReviewer")), false);
  assert.doesNotMatch(settings.textContent, /Review first jobs|Reviewer/);
});
