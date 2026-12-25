"use strict";
require("../helpers/safety.js");
// All tasks: what stands on a task's lane, how many need you, and the words under a title while an agent works.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const { page, source } = require("../helpers/source.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");

const MIN = 60000, pad = n => String(n).padStart(2, "0");
const label = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// Noon today, so that a test never runs over midnight.
const NOON = new Date().setHours(12, 0, 0, 0);
const ask = (n, at, more = {}) => ({ id:`ask-${n}`, kind:"ask", text:"Give the menu a new look.", when:label(at), state:"done", ...more });
const work = (n, from, to, agent, more = {}) => ({ id:`work-${n}`, kind:"work", agent, state:to ? "done" : "active", startedAt:from, endedAt:to || 0, out:to ? "Done." : "", ...more });
const STEP = { via:"Workflow", workflow:{ run:1, step:"review" } };

function timeline(lines, { zh = false } = {}) {
  const { document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const p = { id:"p1", rev:"r1", trunk:"main", code:"", branches:{}, files:[], pictures:[], landed:[], backlog:[], lines };
  const ctx = {
    document, console, LINE_STATUS, ACT:{}, VIEWS:{}, S:{ cur:"p1", route:{ view:"home" }, data:{ p1:p }, plan:[], telemetry:{} },
    $:(sel, root = document) => root.querySelector(sel), $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:name => `<svg data-ic="${name}"></svg>`, av:(agent, size) => `<span class="av" data-agent="${agent}" data-size="${size}"></span>`,
    agentInfo:id => ({ id, name:id, color:"#2563eb" }), plural:(n, one, many) => `${n} ${n === 1 ? one : many}`,
    plainOut:s => String(s || ""), isYours:LINE_STATUS.isYours, isWork:LINE_STATUS.isWork, isEnd:LINE_STATUS.isEnd,
    project:() => p, allLines:x => [...x.lines, ...x.landed, ...x.backlog], lineById:(x, id) => x.lines.find(l => l.id === id),
    lineState:l => l.state || "ready", openQuestions:l => l.questions || [], workRunning:l => l.stations.some(s => s.state === "active"), lineNeedsYou:l => Boolean(l.asking), isTodo:() => false,
    toReview:l => l.stations.some(s => s.kind === "work" && s.state === "done" && !s.reviewed), lineReviewed:() => false, lineHint:() => "", lineHintTag:() => "", isPinned:() => false, lineStopButton:() => "", laneSendHTML:() => "", isOrchReview:() => false, firstLine:s => String(s || "").split("\n")[0], askOnly:s => s, askWords:s => s.text,
    STATE_TEXT:{ ready:"Finished", reviewed:"Reviewed" }, mapFilter:() => "", localStorage:{ getItem:() => null, setItem() {} }, noteShelfRev() {}, syncProjectSummary() {}, bumpRailMeta() {},
    linesIsZh:() => zh, linesTranslateTree() {}, linesAddPhrases(map, patterns = []) { Object.assign(this.words ||= {}, map); (this.rules ||= []).push(...patterns); },
  };
  ctx.linesT = text => { if (!zh) return text; const own = ctx.words?.[text]; if (own) return own; const rule = ctx.rules?.find(([re]) => re.test(text)); return rule ? text.replace(...rule) : text.replace(/^Working · (\d+) min$/, "进行中 · $1 分钟"); };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  const head = page("line");
  vm.runInContext(head.slice(head.indexOf("function stopWords("), head.indexOf("\n}", head.indexOf("function stopWords(")) + 2), ctx);
  for (const file of ["line/task-words.js", "state/telemetry.js"]) vm.runInContext(source(`apps/web/lines/${file}`), ctx, { filename:file });
  const live = source("apps/web/lines/main/telemetry.js");
  vm.runInContext(live.slice(live.indexOf("function paintTelemetryLabels("), live.indexOf("\n}", live.indexOf("function paintTelemetryLabels(")) + 2), ctx);
  vm.runInContext(source("apps/web/lines/panorama.js"), ctx, { filename:"panorama.js" });
  const run = code => vm.runInContext(code, ctx);
  Object.assign(ctx, { NOW:NOON });
  return {
    p, ctx, run, document,
    // One lane as Home draws it, on a clock 600 px wide that ends at noon.
    lane(l) {
      Object.assign(ctx, { L:l });
      const html = run("Pano.rowHTML(project(), L, dayClock(dayKeyOf(NOW), project().lines, NOW, 600))"), box = document.getElementById("view");
      box.innerHTML = `<div class="hl-row" data-row="${l.id}">${html}</div>`;
      return box.firstElementChild;
    },
  };
}
const marks = row => [...row.querySelectorAll(".hl-track .st")].map(x => x.querySelector(".av")?.dataset.agent || x.className.replace(/^st dm dm-/, ""));

test("a lane has one ring for what you asked, and none for what PenEcho asked between a workflow's steps", () => {
  const l = { id:"menu", slug:"menu", title:"New look for the menu", stations:[
    ask(1, NOON - 90 * MIN), work(1, NOON - 89 * MIN, NOON - 70 * MIN, "antigravity"),
    ask(2, NOON - 70 * MIN, STEP), work(2, NOON - 69 * MIN, NOON - 50 * MIN, "claude"),
    ask(3, NOON - 50 * MIN, STEP), work(3, NOON - 49 * MIN, NOON - 30 * MIN, "antigravity"),
    ask(4, NOON - 20 * MIN), work(4, NOON - 19 * MIN, NOON - 5 * MIN, "codex"),
  ] };
  const ui = timeline([l]), row = ui.lane(l);
  assert.deepEqual(marks(row), ["ask", "antigravity", "claude", "antigravity", "ask", "codex"]);
  assert.ok([...row.querySelectorAll(".hl-track .av")].every(x => x.dataset.size === "24"));
  assert.ok(row.querySelector(".hl-track .dm-face.e-review .av[data-agent='codex']"), "the last agent's face carries the state");
  // The same Ask from a Challenger is PenEcho's too; an Ask of yours that is not sent yet still stands there.
  const other = { id:"b", slug:"b", title:"B", stations:[ask(1, NOON - 60 * MIN), work(1, NOON - 59 * MIN, NOON - 40 * MIN, "codex"), ask(2, NOON - 40 * MIN, { challenge:{ role:"brief" } }), work(2, NOON - 39 * MIN, NOON - 20 * MIN, "claude"), ask(3, NOON - 10 * MIN, { unsent:true })] };
  assert.deepEqual(marks(timeline([other]).lane(other)).slice(0, 4), ["ask", "codex", "claude", "unsent"]);
});

test("marks keep their order and never touch, also when many steps share a narrow clock", () => {
  const stations = [];
  for (let i = 0; i < 8; i++) stations.push(ask(i, NOON - (40 - i * 4) * MIN), work(i, NOON - (39 - i * 4) * MIN, NOON - (37 - i * 4) * MIN, ["claude", "codex"][i % 2]));
  const l = { id:"busy", slug:"busy", title:"Busy", stations }, ui = timeline([l]);
  Object.assign(ui.ctx, { L:l });
  for (const width of [220, 340, 700]) {
    const box = ui.document.createElement("div");
    box.innerHTML = ui.run(`timedTrackHTML(project(), L, dayClock(dayKeyOf(NOW), project().lines, NOW, ${width}))`);
    const at = [...box.querySelectorAll(".st")].map(x => ({ x:parseFloat(/left:([\d.]+)%/.exec(x.getAttribute("style"))[1]) / 100 * width, r:x.classList.contains("dm-face") ? 12 : 6 }));
    assert.ok(at.length > 1);
    for (let i = 1; i < at.length; i++) assert.ok(at[i].x - at[i].r >= at[i - 1].x + at[i - 1].r - .6, `${width} px: mark ${i} touches the one before it`);
    assert.ok(at[0].x - at[0].r >= -.6 && at.at(-1).x + at.at(-1).r <= width + .6, `${width} px: a mark leaves the track`);
  }
});

test("while an agent works its lane says the last thing the agent said, and a plain word for what it does before it says anything", () => {
  const l = { id:"menu", slug:"menu", title:"New look for the menu", runStarted:NOON - 5 * MIN, stations:[ask(1, NOON - 6 * MIN), work(1, NOON - 5 * MIN, 0, "antigravity", { now:"Reading menu.html" })] };
  const words = (ui, own = l) => ui.lane(own).querySelector(".hl-words").textContent;
  assert.equal(words(timeline([l])), "Reading menu.html");
  assert.equal(words(timeline([l], { zh:true })), "正在读取 menu.html", "PenEcho's own words follow the page's language");
  const spoken = { ...l, stations:[l.stations[0], { ...l.stations[1], saying:"Checking it at 390 and 1440 wide." }] };
  assert.equal(words(timeline([spoken]), spoken), "Checking it at 390 and 1440 wide.");
  assert.equal(words(timeline([spoken], { zh:true }), spoken), "Checking it at 390 and 1440 wide.", "an agent's words stay its own");
});

test("a live update changes the words and the minutes of a lane in place", () => {
  const l = { id:"menu", slug:"menu", title:"New look for the menu", running:true, runStarted:Date.now() - 5 * MIN, stations:[ask(1, NOON - 6 * MIN), work(1, Date.now() - 5 * MIN, 0, "antigravity", { now:"Thinking" })] };
  const ui = timeline([l], { zh:true }), row = ui.lane(l), before = row.querySelector(".hl-words");
  assert.equal(before.textContent, "Thinking");
  const res = ui.ctx.applyTelemetry("p1", { seq:2, runs:[{ slug:"menu", stepId:"work-1", now:"Reading menu.html", saying:"The loaf comes first." }] });
  assert.deepEqual([...res.slugs], ["menu"]);
  ui.ctx.paintTelemetryLabels(ui.p, ui.ctx.S.telemetry.p1, res);
  assert.equal(row.querySelector(".hl-words"), before, "the row is not drawn again");
  assert.equal(before.textContent, "The loaf comes first.");
  assert.match(row.querySelector(".hl-say").textContent, /^进行中 · \d+ 分钟$/, "the live label stays in the page's language");
  // When the agent goes on to a new Work it has said nothing yet.
  ui.ctx.applyTelemetry("p1", { seq:3, runs:[{ slug:"menu", stepId:"work-1", now:"Saving result" }] });
  assert.equal(l.stations[1].saying, "");
});

test("a lane that also names its branch keeps that name until it is drawn again", () => {
  const l = { id:"menu", slug:"menu", title:"New look for the menu", branch:"work/menu", stations:[ask(1, NOON - 6 * MIN), work(1, NOON - 5 * MIN, 0, "codex", { now:"Reading menu.html" })] };
  const ui = timeline([l]);
  ui.p.code = "/code";
  Object.assign(ui.ctx, { L:l });
  const box = ui.document.getElementById("view");
  box.innerHTML = `<div class="hl-row" data-row="menu">${ui.run("Pano.rowHTML(project(), L, null, { sub:{ id:'root', branch:'' } })")}</div>`;
  assert.equal(box.querySelector(".hl-words").textContent, "work/menu · Reading menu.html");
  ui.ctx.paintTelemetryLabels(ui.p, {}, ui.ctx.applyTelemetry("p1", { seq:2, runs:[{ slug:"menu", stepId:"work-1", now:"Reading menu.html", saying:"The loaf comes first." }] }));
  assert.equal(box.querySelector(".hl-words").textContent, "work/menu · Reading menu.html");
});

test("today's lanes carry the line for now, an earlier day's do not", () => {
  const code = source("apps/web/lines/panorama.js"), css = source("apps/web/lines/desk.css");
  assert.match(code, /<section class="hl-dayset\$\{x\.clock\?\.today \? ' is-today' : ''\}"/);
  assert.match(css, /\.hl-dayset\.is-today::after \{[^}]*pointer-events: none/);
  const ui = timeline([]);
  assert.equal(ui.run("dayClock(dayKeyOf(NOW), [], NOW, 600).today"), true);
});
