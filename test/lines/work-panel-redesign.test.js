"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// Work panel B: a quiet header, Result / Steps / Helpers / Run tabs, and one persistent verdict row with Accept, Not good and
// quick Review with. Larger view lives in More. These load the real Lines client files into a small DOM and read what the panel draws.
function loadPanel({ line, extra = "", search = "" } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><aside id="lpPanel"></aside></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
    window.Element.prototype.focus ||= function focus() { document.__focused = this; };
  }
  document.adoptedStyleSheets = [];
  const proj = { id:"p1", name:"PenEcho", code:true, trunk:"main", lines:[line], landed:[], backlog:[], notes:[], pictures:[], files:[], vault:{ path:"/docs" } };
  const toasts = [];
  const ctx = vm.createContext({
    window, document, URLSearchParams, URL,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    HOSTED:null, EMBED:null, navigationTransition:0,
    navigator:{ platform:"MacIntel" }, location:{ hash:"", search }, innerWidth:1440, innerHeight:900,
    CSSStyleSheet:class { replaceSync() {} }, history:{ replaceState() {}, pushState() {} }, MutationObserver:class { observe() {} disconnect() {} }, localStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    matchMedia:() => ({ matches:false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {}, removeEventListener() {}, requestAnimationFrame:fn => fn(), cancelAnimationFrame() {},
    CSS:{ escape:s => String(s) },
    fetch:async () => ({ ok:true, status:200, json:async () => ({}) }),
    can:() => true, homeShape:() => "code", embedCanvas:() => ({}), embedShown() {},
    highlightSource:text => String(text), toast:m => toasts.push(m), syncComposer() {}, renderPathPreview() {}, railSettingsHTML:() => "",
    orchSettings:() => ({ reviewer:"auto", reviewers:[{ id:"codex", name:"Codex", agent:"codex", model:"gpt-6.1-sol", effort:"high" }] }),
  });
  ctx.globalThis = ctx;
  for (const name of ["core", "state", "panorama", "composer", "pages", "desk", "line", "hosted"]) {
    vm.runInContext(require("../helpers/source.js").source(`apps/web/lines/${name}.js`), ctx, { filename:name });
  }
  ctx.__proj = proj; ctx.__toasts = toasts;
  vm.runInContext(`
    refreshAfterChange = refreshChrome = renderRail = renderSwitcher = scrollToItem = scrollToLatest = syncHash = go = () => {};
    pollActivity = async () => {};
    loadState = async () => false; loadProjects = async () => [];
    S.cur = "p1"; S.data.p1 = __proj; S.route = { view:"line", line:"demo" };
    S.agents = [{ id:"claude", name:"Claude Code", available:true, runs:true, opens:true }, { id:"codex", name:"Codex", available:true, runs:true, opens:true }];
    ${extra}
  `, ctx);
  return { ctx, document, proj, toasts, run:code => vm.runInContext(code, ctx) };
}

const work = (over = {}) => ({ id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", pictures:[], reviewed:false, detail:"lines/demo/work-1.md", took:"2m 10s", ...over });
const lineOf = (stations, over = {}) => ({ id:"demo", slug:"demo", title:"Demo", status:"done", workdir:"/code/demo", branch:"main", topicPath:"lines/demo.md", stations, ask:{ text:"", files:[] }, result:{ text:"", files:[] }, questions:[], pictures:[], labels:[], ...over });
const ask = { id:"ask-0", kind:"ask", text:"Do it", when:"2026-12-09 10:00" };

test("agent selection is visible on entry and in Run, escaped and honest for legacy runs", () => {
  const { run } = loadPanel({ line:lineOf([ask, work({ agentSelection:"manual" })]) });
  run("globalThis.l = lineById(project(), 'demo'); globalThis.w = l.stations[1]");
  assert.match(run("panelTabsHTML(l, w, null, {}, 'result')"), /Why this agent.*You chose/);
  assert.match(run("runInfoHTML(l, w)"), /^<p class="lpp-agent-reason".*Step 1/);
  assert.doesNotMatch(run("panelTabsHTML(l, w, null, {}, 'run')"), /lpp-agent-reason/);
  assert.match(run("runInfoHTML(l, { ...w, agentSelection:'', agentAutoWhy:'<script>why' })"), /&lt;script/);
  assert.match(run("agentReason(l, { ...w, agentSelection:'', savedAgent:'Opus' })"), /not recorded/);
  assert.match(run("agentReason(l, { ...w, agentSelection:'inherited', agentSourceWork:'work-3' })"), /Run 3/);
});

test("a finished Work's header holds its identity, More and Close; Larger view and the old strip are not there", () => {
  const w = work();
  const { run } = loadPanel({ line:lineOf([ask, w]) });
  const head = run(`panelHead(lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.match(head, /class="lpp-face"/, "the agent stays beside the Work name");
  assert.match(head, /data-act="panel-more"[^>]*aria-haspopup="menu"/, "one labelled More menu");
  assert.match(head, /<span>More<\/span>/, "More is a word, not a bare dots button");
  assert.match(head, /data-act="panel-close"/);
  for (const gone of ["panel-pop", "line-refer", "result-mode", "work-scope", "work-review", "lpp-toolbar", "preview-work-file", "copy-refs", "open-desktop", "Difficulty"]) {
    assert.ok(!head.includes(gone), `${gone} is not in the header any more`);
  }
  assert.equal((head.match(/data-act="/g) || []).length <= 3, true, "at most Copy, More and Close");
  run(`S.panelPopped = true`);
  assert.match(run(`panelHead(lineById(project(), "demo"), lineById(project(), "demo").stations[1])`), /data-act="panel-pop"[^>]*aria-label="Back to side panel"/, "the larger view has a way back");
});

test("More lists every less-used feature in one menu, and Discard only for a Work that failed", () => {
  const fine = work();
  const bad = work({ id:"work-2", state:"error", detail:"lines/demo/work-2.md" });
  const { run } = loadPanel({ line:lineOf([ask, fine, bad]) });
  const labelsOf = (i, over = "") => JSON.parse(run(`(() => { const l = lineById(project(), "demo"); ${over}; return JSON.stringify(panelMoreItems(project(), l, l.stations[${i}]).filter(x => x.label).map(x => x.label)); })()`));
  const done = labelsOf(1);
  for (const label of ["Refer to this Run", "Larger view", "Open Run file", "Copy folder path"]) assert.ok(done.includes(label), `${label} is in More`);
  assert.ok(!done.includes("Run info and tokens"), "Run has its own tab, not a duplicate menu row");
  assert.ok(!done.includes("Discard this run"), "a finished Work has nothing to discard");
  const failed = labelsOf(2);
  assert.ok(failed.includes("Discard this run"), "Discard is in More for a failed Work");
  const archived = labelsOf(2, "l.archived = true");
  assert.ok(!archived.includes("Discard this run") && !archived.includes("Refer to this Run"), "an archived Line changes nothing, so More has neither");
});

// A stopped Work has no Discard (only a failed one does), so the one way to get rid of it is Delete: in More, below a rule, asking twice.
test("More has Delete this Work for a stopped, failed or finished Work, and not for one that is running or waiting its turn", () => {
  const stopped = work({ id:"work-1", state:"off", off:"stopped", stopWhy:"stopped", detail:"lines/demo/work-1.md" });
  const failed = work({ id:"work-2", state:"error", detail:"lines/demo/work-2.md" });
  const fine = work({ id:"work-3", detail:"lines/demo/work-3.md" });
  const { run } = loadPanel({ line:lineOf([ask, stopped, failed, fine]) });
  const rows = (i, over = "") => JSON.parse(run(`(() => { const l = lineById(project(), "demo"); ${over}; return JSON.stringify(panelMoreItems(project(), l, l.stations[${i}]).map(x => x.sep ? "---" : x.label + (x.cls ? ":" + x.cls : ""))); })()`));
  for (const i of [1, 2, 3]) {
    const list = rows(i);
    assert.ok(list.includes("Delete this Run:is-danger"), `station ${i} has a red Delete this Run`);
    assert.equal(list[list.indexOf("Delete this Run:is-danger") - 1] === "---" || list[list.indexOf("Delete this Run:is-danger") - 1] === "Discard this run:is-danger", true, "it sits below the rule, with Discard");
    assert.equal(list[list.length - 1], "Delete this Run:is-danger", "and it is the last row, the furthest from Copy");
  }
  assert.ok(!rows(1, 'l.stations[1].state = "active"').some(x => /^Delete/.test(x)), "a Work that runs is stopped first");
  assert.ok(!rows(1, 'l.stations[1].state = "todo"; l.stations[2].state = "active"').some(x => /^Delete/.test(x)), "a Work in the queue is taken out of it instead");
});

test("Delete this Work is hidden in a read-only view and on penecho.ai where only a stopped one can go", () => {
  const rows = (station, search = "") => {
    const { run } = loadPanel({ line:lineOf([ask, station]), search });
    return JSON.parse(run(`(() => { const l = lineById(project(), "demo"); return JSON.stringify(panelMoreItems(project(), l, l.stations[1]).filter(x => x.label).map(x => x.label)); })()`));
  };
  const stopped = work({ state:"off", off:"stopped", stopWhy:"stopped" });
  assert.ok(rows(stopped, "?hosted=demo-project").includes("Delete this Run"), "a stopped Work can be deleted on penecho.ai");
  assert.ok(!rows(work(), "?hosted=demo-project").includes("Delete this Run"), "a finished one cannot there: it has no trash to come back from");
  assert.ok(!rows(stopped, "?shared=12345678-1234-1234-1234-123456789abc").includes("Delete this Run"), "a read-only view changes nothing");
});

test("choosing Delete this Work asks what goes, then Are you sure, and only then deletes that Work", async () => {
  const stopped = work({ id:"work-1", state:"off", off:"stopped", stopWhy:"stopped", label:"Work 1", detail:"lines/demo/work-1.md" });
  const { run, document } = loadPanel({ line:lineOf([ask, stopped], { status:"stopped" }) });
  run(`
    var __calls = [];
    act = async (l, verb, body) => { __calls.push({ verb, body }); return { ok:true }; };
    const orig = document.createElement.bind(document);
    document.createElement = tag => { const el = orig(tag); if (tag === "dialog") { el.showModal = () => el.setAttribute("open", ""); el.close = () => { el.removeAttribute("open"); el.dispatchEvent(new window.Event("close")); }; } return el; };
    S.lineSel = lineById(project(), "demo").stations[1];
    var __closed = 0; const realClose = ACT["panel-close"]; ACT["panel-close"] = () => { __closed++; return realClose(); };
  `);
  run(`(() => { const l = lineById(project(), "demo"); panelMoreItems(project(), l, l.stations[1]).find(x => x.label === "Delete this Run").fn(); })()`);
  const dialog = () => document.querySelector("dialog.node-delete-dialog");
  assert.ok(dialog(), "a prompt opened");
  assert.match(dialog().textContent, /Delete Run 1\?/, "the first prompt names what goes");
  assert.equal(run("__calls.length"), 0, "nothing is deleted yet");
  dialog().querySelector("form").onsubmit({ preventDefault() {} });
  assert.match(dialog().textContent, /Are you sure\?/, "then it asks once more");
  assert.equal(run("__calls.length"), 0, "still nothing deleted");
  await dialog().querySelector("form").onsubmit({ preventDefault() {} });
  assert.equal(run("__calls.length"), 1);
  assert.equal(run("__calls[0].verb"), "drop-yours");
  assert.equal(run("__calls[0].body.step"), "work-1", "the Work asked about");
  assert.ok(run("__calls[0].body.seen.kind") === "work", "with what was shown, so a changed Line refuses it");
  assert.ok(!dialog(), "the prompt is gone");
  assert.equal(run("__closed"), 1, "and the panel of the deleted Work closes with it");
});

test("an error, a usage limit, a sandbox that would not start and a Stop are each one card with only the buttons that apply", () => {
  const stations = [ask, work({ id:"work-1", state:"error", stopWhy:"error", canContinue:true }), { id:"ask-2", kind:"ask", text:"again", when:"2026-12-09 10:05" }];
  const { run } = loadPanel({ line:lineOf(stations, { status:"error" }) });
  const card = extra => run(`(() => { const l = lineById(project(), "demo"), s = l.stations[1]; Object.assign(s, ${JSON.stringify(extra)}); return panelStatusCardHTML(l, s, ${JSON.stringify(extra.__raw || "")}); })()`);
  const error = card({ __raw:"Connection to the model dropped" });
  assert.equal((error.match(/class="lpp-status /g) || []).length, 1, "one card");
  assert.match(error, /is-error/);
  assert.match(error, /Stopped with an error/);
  assert.match(error, /Connection to the model dropped/);
  assert.match(error, /data-act="continue-work"/);
  assert.match(error, /data-act="discard-ask"/, "Discard asks first");
  assert.ok(!/Undo/.test(error), "there is no Undo, as nothing backs it");
  const raw = card({ __raw:"Error: x\n    at a (b.js:1)\n    at c (d.js:2)" });
  assert.match(raw, /<details class="lpp-status-more">/, "a trace folds into one control");
  assert.match(raw, /data-act="copy-error"/);
  const sandbox = card({ sandboxFailed:true, __raw:"" });
  assert.match(sandbox, /is-sandbox/);
  assert.match(sandbox, /Codex could not start its sandbox in this folder/);
  assert.match(sandbox, /data-act="sandbox-settings"/);
  assert.equal((sandbox.match(/lpp-status /g) || []).length, 1, "one box, not a red box on top of a red box");
  const limit = card({ sandboxFailed:false, stopWhy:"limit", __raw:"" });
  assert.match(limit, /is-limit/);
  assert.match(limit, /usage limit/);
  const stopped = card({ state:"off", off:"stopped", stopWhy:"stopped", canContinue:false, __raw:"" });
  assert.match(stopped, /is-stopped/);
  assert.match(stopped, /You stopped it/);
  assert.ok(!/discard-ask/.test(stopped), "only a failed Work can be discarded");
});

test("the Discard confirm is in the card and Cancel gives the plain button back", () => {
  const { run } = loadPanel({ line:lineOf([ask, work({ state:"error", stopWhy:"error" })], { status:"error" }) });
  const html = ask => run(`(() => { S.discardAsk = ${JSON.stringify(ask)}; const l = lineById(project(), "demo"); return panelStatusCardHTML(l, l.stations[1]); })()`);
  assert.match(html("work-1"), /Discard this run\?[\s\S]*data-act="discard-work"[\s\S]*data-act="discard-cancel"/);
  assert.match(html(null), /data-act="discard-ask"/);
  assert.doesNotMatch(html(null), /data-act="discard-work"/);
});

test("a Work waiting for the one running shows its two ways on in a card, not the header", () => {
  const running = work({ id:"work-1", state:"active" });
  const queued = work({ id:"work-2", state:"todo", detail:"" });
  const { run } = loadPanel({ line:lineOf([ask, running, { id:"ask-2", kind:"ask", state:"done", text:"next", when:"2026-12-09 10:05" }, queued], { status:"working", running:true }) });
  const card = run(`queuedCardHTML(lineById(project(), "demo"), lineById(project(), "demo").stations[3])`);
  assert.match(card, /Queued behind Claude/);
  assert.match(card, /data-act="start-queued"/);
  assert.match(card, /data-act="unqueue-work"/);
  assert.doesNotMatch(run(`panelHead(lineById(project(), "demo"), lineById(project(), "demo").stations[3])`), /start-queued|unqueue-work/);
});

test("Result, Steps and Run are top-level tabs, with one pane showing and no old drawer or run strip", () => {
  const { run, document } = loadPanel({ line:lineOf([ask, work({ model:"claude-opus", picked:{ model:"opus", effort:"high" } })]) });
  document.getElementById("view").innerHTML = run(`panelBody(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  run(`S.lineSel = lineById(project(), "demo").stations[1]; syncPanelHelpers(project(), lineById(project(), "demo"), S.lineSel)`);
  const foot = document.querySelector("footer.lpp-bottom.is-work");
  assert.ok(foot?.querySelector("#lppVerdict"), "the verdict stays below the selected pane");
  assert.ok(!document.querySelector("#lppFoot, #lppDetails, .lpp-run-strip"), "the old run control and drawer are gone");
  assert.ok(!document.querySelector("#lppTokens, #lppWhere, .where-card, .lpp-bottom-bar"), "metadata is not duplicated above the body");
  const tabs = [...document.querySelectorAll('#lppHTabs [role="tab"]')];
  assert.deepEqual(tabs.map(t => t.dataset.tab), ["result", "steps", "run"]);
  assert.equal(tabs.filter(t => t.getAttribute("aria-selected") === "true").length, 1);
  assert.equal(document.querySelector("#lppHTab-result").getAttribute("aria-selected"), "true");
  assert.equal(document.querySelector("#lppPane-result").hidden, false);
  for (const key of ["steps", "run"]) assert.equal(document.querySelector(`#lppPane-${key}`).hidden, true);
  assert.ok(!/Difficulty|work-scope/.test(document.getElementById("view").innerHTML), "no Difficulty in the panel");
});

test("the verdict has Accept, Not good and quick Review with, then Accepted or the bad-note state with Undo", () => {
  const { run } = loadPanel({ line:lineOf([ask, work()]) });
  const verdict = run(`panelVerdictHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.match(verdict, /data-act="panel-accept"[^>]*>Accept</);
  assert.match(verdict, /data-act="work-rate"[^>]*data-rating="bad"[^>]*>Not good</);
  assert.match(verdict, /data-act="work-review"[^>]*[\s\S]*Review with[\s\S]*Auto/);
  assert.match(verdict, /data-act="work-review-pick"[^>]*aria-label="Choose reviewer"/);
  assert.doesNotMatch(verdict, /work-reviewed|data-rating="good"|Difficulty/);

  run(`Object.assign(lineById(project(), "demo").stations[1], { reviewed:true, rating:"good" })`);
  const accepted = run(`panelVerdictHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.match(accepted, /Accepted<\/span>[\s\S]*data-act="panel-unaccept"[^>]*>Undo</);
  assert.match(accepted, /Review with/);

  run(`Object.assign(lineById(project(), "demo").stations[1], { reviewed:false, rating:"bad", ratingNote:"Missed a step" })`);
  const bad = run(`panelVerdictHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.match(bad, /Not good<\/span>[\s\S]*data-act="work-rate"[^>]*data-rating="bad"[^>]*>Undo</);
  assert.match(bad, /class="rate-note-input"[^>]*value="Missed a step"/);
  assert.match(bad, /data-act="work-rate-note"/);
});

test("quick Review with appears only for finished work that can be reviewed here", () => {
  const { run } = loadPanel({ line:lineOf([ask, work()]) });
  const html = () => run(`panelVerdictHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.match(html(), /data-act="work-review"/);
  run(`lineById(project(), "demo").archived = true`);
  assert.doesNotMatch(html(), /data-act="work-review"/);
  run(`lineById(project(), "demo").archived = false; lineById(project(), "demo").stations[1].state = "active"`);
  assert.doesNotMatch(html(), /data-act="work-review|panel-accept|work-rate"/);
});

test("Run info lists folder, branch, agent, model and access, and says so when nothing was recorded", () => {
  const w = work({ agent:"codex", picked:{ model:"gpt-6.1-sol", effort:"high" }, access:"reviewed", selectedAccess:"reviewed" });
  const { run } = loadPanel({ line:lineOf([ask, w]) });
  const info = run(`runInfoHTML(lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  for (const word of ["Folder", "/code/demo", "Branch", "main", "Agent", "Model", "high effort", "Access", "Reviewed"]) assert.ok(info.includes(word), `${word} is in Run info`);
  assert.match(info, /data-act="copy-path"/);
  const blank = loadPanel({ line:lineOf([ask, work({ agent:"you" })], { workdir:"", branch:"" }) }).run(`runInfoHTML(lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.match(blank, /Nothing was recorded for this run\./);
});

test("Markdown source shows a Back to reading bar, and a refresh of the footer never replaces the note being typed", () => {
  const { run, document } = loadPanel({ line:lineOf([ask, work({ rating:"bad", ratingNote:"Clear" })]) });
  run(`S.resultMode = "source"; globalThis.__html = resultHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1], { workResult:"Done it." })`);
  const html = run("__html");
  assert.match(html, /class="lpp-src-bar"[\s\S]*data-act="result-mode" data-mode="read"[\s\S]*Back to reading/);
  run(`S.resultMode = "read"`);
  document.getElementById("view").innerHTML = run(`panelBody(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  const input = document.querySelector(".rate-note-input");
  assert.ok(input, "the note field is there for a rated Work");
  input.value = "half typed";
  Object.defineProperty(document, "activeElement", { configurable:true, get: () => input });
  run(`lineById(project(), "demo").stations[1].ratingNote = "Changed elsewhere"; S.lineSel = lineById(project(), "demo").stations[1]; syncPanelFoot(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.equal(document.querySelector(".rate-note-input").value, "half typed", "the field being typed in stays as it is");
});

test("tabs keep one selected stop and show only their own pane", () => {
  const { run, document } = loadPanel({ line:lineOf([ask, work()]) });
  document.getElementById("view").innerHTML = run(`panelBody(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  run(`S.lineSel = lineById(project(), "demo").stations[1]; syncPanelHelpers(project(), lineById(project(), "demo"), S.lineSel); ACT["panel-htab"]({ dataset:{ tab:"run" } })`);
  assert.equal(document.getElementById("lppHTab-run").getAttribute("aria-selected"), "true");
  assert.equal(document.getElementById("lppHTab-result").getAttribute("aria-selected"), "false");
  assert.equal(document.getElementById("lppHTab-run").getAttribute("tabindex"), "0");
  assert.equal(document.getElementById("lppHTab-result").getAttribute("tabindex"), "-1", "roving tabindex: one tab stop");
  assert.equal(document.getElementById("lppPane-run").hidden, false);
  for (const key of ["result", "steps", "challengers", "skills", "sublines"]) assert.equal(document.getElementById(`lppPane-${key}`).hidden, true);
  run(`ACT["panel-htab"]({ dataset:{ tab:"steps" } })`);
  assert.equal(document.getElementById("lppPane-steps").hidden, false);
  assert.equal(document.getElementById("lppPane-run").hidden, true);
});

test("while it works the header has one labelled Stop, the footer has no verdict, and Steps is the first tab", () => {
  const { run, document } = loadPanel({ line:lineOf([ask, work({ state:"active", stopOne:true })], { status:"working", running:true }) });
  const foot = run(`panelFootTopHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.doesNotMatch(foot, /work-stop|work-rate|work-reviewed|panel-accept|work-review/);
  const head = run(`panelHead(lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  assert.equal((head.match(/data-act="work-stop"/g) || []).length, 1);
  assert.match(head, />Stop</);
  document.getElementById("view").innerHTML = run(`panelBody(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  run(`S.lineSel = lineById(project(), "demo").stations[1]; syncPanelHelpers(project(), lineById(project(), "demo"), S.lineSel)`);
  assert.equal(document.getElementById("lppHTab-steps").getAttribute("aria-selected"), "true");
});

test("no client or style source still draws or styles Difficulty", () => {
  const dir = path.join(__dirname, "../../apps/web/lines");
  for (const name of fs.readdirSync(dir).filter(n => /\.(js|css)$/.test(n) && !/^bundle|^head-bundle/.test(n))) {
    const text = fs.readFileSync(path.join(dir, name), "utf8");
    assert.ok(!/lp-scope|lpp-scope|work-scope|saveWorkScope|WORK_SCOPES|>Difficulty</.test(text), `${name} has no Difficulty UI`);
    assert.ok(!/['"]Difficulty:?['"]/.test(text), `${name} has no Difficulty strings`);
  }
  // What Auto uses is still there: the scope the server keeps and the endpoint that sets it.
  const job = require("../helpers/source.js").source("packages/language/job-scope.js");
  assert.match(job, /orchScope|scope/);
});

test("penecho.ai leaves out the More rows its computer-only buttons would have run, and a read-only view changes nothing", () => {
  const rows = ({ search = "", onComputer = false } = {}) => {
    const { run } = loadPanel({ line:lineOf([ask, work({ state:"error", stopWhy:"error" })]), search });
    if (search) run(`HOSTED.onComputer = ${onComputer}`);
    return JSON.parse(run(`(() => { const l = lineById(project(), "demo"); return JSON.stringify(panelMoreItems(project(), l, l.stations[1]).filter(x => x.label).map(x => x.label)); })()`));
  };
  const computer = rows();
  assert.ok(computer.includes("Copy folder path") && computer.includes("Discard this run"), "on a computer both are there");
  const cloud = rows({ search:"?hosted=demo-project" });
  assert.ok(!cloud.includes("Copy folder path"), "penecho.ai has no folder to copy");
  assert.ok(cloud.includes("Larger view") && cloud.includes("Refer to this Run") && cloud.includes("Discard this run"), "what works there stays");
  const mirrored = rows({ search:"?hosted=demo-project", onComputer:true });
  assert.ok(!mirrored.includes("Discard this run"), "a project that lives on a computer is discarded there");
  const read = rows({ search:"?shared=12345678-1234-1234-1234-123456789abc" });
  assert.ok(!read.includes("Refer to this Run") && !read.includes("Discard this run"), "a read-only view changes nothing");
  assert.ok(read.includes("Larger view") && read.includes("Open Run file"), "but it can read");
  // The hidden-parts lists cover the verdict and the computer-only Run info rows.
  const source = require("../helpers/source.js").source("apps/web/lines/hosted.js");
  assert.match(source, /'\.lpp-run-where'/);
  assert.match(source, /'\.lpp-rate-box'/);
});

test("Accept and Undo keep the same Line task, while rating-only Works use the rating endpoint", () => {
  const { run } = loadPanel({ line:lineOf([ask, work()]) });
  run(`
    lineStepsModel = () => ({ tasks:[{ id:"task-1", mainRun:{ s:lineById(project(), "demo").stations[1] } }] });
    globalThis.__marks = [];
    setTaskReviewed = (el, reviewed, opts) => { __marks.push({ task:el.dataset.task, steps:el.dataset.steps, reviewed, opts }); };
    ACT["panel-accept"]({ dataset:{ line:"demo", step:"work-1" } });
    ACT["panel-unaccept"]({ dataset:{ line:"demo", step:"work-1" } });
  `);
  const marks = JSON.parse(run(`JSON.stringify(__marks)`));
  assert.equal(marks[0].task, "task-1");
  assert.equal(marks[1].task, "task-1", "Undo reopens the same task Accept completed");
  assert.equal(marks[0].reviewed, true);
  assert.equal(marks[1].reviewed, false);
  assert.equal(marks[0].opts.targetStepId, "work-1");
  assert.equal(marks[0].steps, "work-1");
  assert.equal(marks[1].steps, "work-1");
  run(`
    delete lineById(project(), "demo").stations[1].reviewed;
    globalThis.__ratings = []; saveWorkRating = (line, step, rating) => { __ratings.push({ line, step, rating }); };
    ACT["panel-accept"]({ dataset:{ line:"demo", step:"work-1" } });
    ACT["panel-unaccept"]({ dataset:{ line:"demo", step:"work-1" } });
  `);
  assert.deepEqual(JSON.parse(run(`JSON.stringify(__ratings.map(x => x.rating))`)), ["good", ""]);
});

test("loading, working and empty results each say what is happening", () => {
  const { run } = loadPanel({ line:lineOf([ask, work()]) });
  const loading = run(`resultHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1], { loading:true })`);
  assert.match(loading, /role="status"[\s\S]*Loading result…/);
  run(`lineById(project(), "demo").stations[1].state = "active"`);
  assert.match(run(`resultHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1], null)`), /Working\. The result shows here when it ends\./);
  run(`lineById(project(), "demo").stations[1].state = "done"`);
  assert.match(run(`resultHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1], null)`), /The agent left no message for this one\./);
});

test("a bad Work's note has Save note, and Undo takes the rating and its note off", () => {
  const { ctx, run } = loadPanel({ line:lineOf([ask, work({ rating:"bad", ratingNote:"Missed a step" })]) });
  const html = run(`panelVerdictHTML(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  const note = html.slice(html.indexOf("lpp-rate-note"));
  assert.match(note, /data-act="work-rate-note"/);
  assert.match(html, /data-act="work-rate"[^>]*data-rating="bad"[^>]*title="Clear this rating and its note"[^>]*>Undo</);
  run(`saveWorkRating = async (line, step, rating) => { globalThis.__saved = rating; }; ACT["work-rate"]({ dataset:{ line:"demo", step:"work-1", rating:"bad" } })`);
  assert.equal(ctx.__saved, "", "pressing Undo sends no rating");
});

test("the Run panel has no Impact map tab: the Task's Live map page shows what each Run changed", () => {
  const { run, document } = loadPanel({ line:lineOf([ask, work()]) });
  run(`
    globalThis.__mountedImpact = [];
    window.CodeMapImpact = {
      enabled: () => true,
      slot: () => '<section class="cmi-impact" aria-label="Impact map"></section>',
      mountImpact: (el, opts) => { __mountedImpact.push(opts.view); }
    };
  `);
  document.getElementById("view").innerHTML = run(`panelBody(project(), lineById(project(), "demo"), lineById(project(), "demo").stations[1])`);
  run(`S.lineSel = lineById(project(), "demo").stations[1]; syncPanelHelpers(project(), lineById(project(), "demo"), S.lineSel)`);
  const tabs = [...document.querySelectorAll('#lppHTabs [role="tab"]')];
  assert.deepEqual(tabs.map(t => t.dataset.tab), ["result", "steps", "run"]);
  assert.equal(document.querySelector("#lppPanel .cmi-impact, .lpp .cmi-impact"), null);
  assert.equal(document.getElementById("lppPane-impact"), null);
  assert.deepEqual(JSON.parse(run(`JSON.stringify(__mountedImpact)`)).filter(v => v === "run"), []);
});
