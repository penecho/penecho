"use strict";
require("../helpers/safety.js");
// The Result column beside a Task's steps: what it shows, when it stands there, and what it leaves alone.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { loadLineUi } = require("../helpers/line-page.js");
const { source } = require("../helpers/source.js");
const { workOutputs } = require("../../modules/projects/work-outputs.js");

const SLUG = "order-ahead", file = name => `files/${SLUG}/${name}`;
const ask = (index, text) => ({ id:`ask-${index}`, index, kind:"ask", text, when:`2026-12-2${index} 10:00`, files:[], pictures:[] });
const work = (index, outputs, more = {}) => ({ id:`work-${index}`, index, kind:"work", label:`Run ${index}`, agent:"claude", state:"done", out:"Done.", pictures:[], outputs, ...more });
const pageOut = (name, more = {}) => ({ kind:"page", path:file(name), title:name.replace(".html", ""), ...more });
const taskOf = stations => ({ id:SLUG, slug:SLUG, title:"Order ahead", status:"done", topicPath:`lines/${SLUG}.md`, stations });

// A page with a real size, as a browser gives it one. wide: the width of the Task page beside the sidebar.
function openTask(line, { wide = 1180, windowWide = 1440, kept = {}, pictures = [], extra = {} } = {}) {
  const names = new Set([...line.stations.flatMap(s => (s.outputs || []).map(o => o.path)), ...pictures.flatMap(c => [c.path, c.source])]);
  const ui = loadLineUi({ line, files:[...names].filter(Boolean).map(p => ({ path:p, mtime:100 })), pictures });
  const store = new Map(Object.entries(kept)), sizes = [];
  Object.assign(ui.context, {
    innerWidth:windowWide,
    ResizeObserver:class { constructor(fn) { this.fn = fn; } observe(el) { sizes.push({ el, fn:this.fn }); } disconnect() {} },
    localStorage:{ getItem:k => store.get(k) ?? null, setItem:(k, v) => store.set(k, String(v)), removeItem:k => store.delete(k) },
    getComputedStyle:() => ({ paddingLeft:"0", paddingRight:"0", paddingTop:"0", paddingBottom:"0" }),
    canReview:s => s.kind === "work" && s.state === "done",
    ...extra,
  });
  for (const part of ["ppt.js", "deck.js"]) vm.runInContext(source(`apps/web/lines/${part}`), ui.context, { filename:part });
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  const page = ui.document.getElementById("linePage");
  let width = wide;
  Object.defineProperty(page, "clientWidth", { configurable:true, get:() => width });
  const paint = () => ui.context.paintLineLifecycle(ui.proj, line);
  paint();
  return {
    ...ui, page, paint, store, sizes,
    column:() => ui.document.getElementById("lpResult"),
    stage:() => ui.document.querySelector("#lpResult .rp-stage"),
    act:(name, data = {}) => ui.ACT[name]({ dataset:data, closest:() => null }),
    resize:w => { width = w; for (const s of sizes) if (s.el === page) s.fn(); },
  };
}
const soon = (ms = 20) => new Promise(done => setTimeout(done, ms));

test("the newest result to look at stands beside the steps, and has no small preview of its own in the conversation", () => {
  const ui = openTask(taskOf([
    ask(1, "Make the pickup page"), work(1, [pageOut("first.html")]),
    ask(2, "Make it warmer"), work(2, [pageOut("second.html")]),
    ask(3, "Write the release note"), work(3, [{ kind:"document", path:file("note.md"), title:"Note" }]),
  ]));
  assert.ok(ui.page.classList.contains("has-result"));
  assert.equal(ui.stage().dataset.kind, "page");
  assert.equal(ui.stage().dataset.key, file("second.html"), "a document is not looked at here, so the last page stays");
  assert.ok(ui.document.querySelector(`#lt-task-ask-1 .lt-page-thumb[data-path="${file("first.html")}"]`), "an earlier request keeps its preview");
  assert.equal(ui.document.querySelector(`#lt-task-ask-2 .lt-page-thumb[data-path="${file("second.html")}"]`), null, "it is not shown twice");
});

test("it opens with what was chosen, else with what the last Run made: a page before a picture", () => {
  const made = [pageOut("calm.html"), pageOut("bold.html"), { kind:"picture", path:file("shot.png"), title:"Shot" }];
  assert.equal(openTask(taskOf([ask(1, "Two looks"), work(1, made)])).stage().dataset.key, file("calm.html"));
  assert.equal(openTask(taskOf([ask(1, "Two looks"), work(1, made, { reviewed:true, chosenOutput:file("bold.html"), chosenOutputTitle:"bold" })])).stage().dataset.key, file("bold.html"));
  assert.equal(openTask(taskOf([ask(1, "A page"), work(1, [made[2], made[1]])])).stage().dataset.key, file("bold.html"));
  assert.equal(openTask(taskOf([ask(1, "A picture"), work(1, [made[2]])])).stage().dataset.kind, "pic");
});

test("a workflow's page stands beside the steps as soon as one step has made it, while the next one checks it", () => {
  const flow = (states, more = {}) => ({ id:"ui-design", name:"UI design", state:"running", run:1, steps:[
    { id:"design", name:"Design", type:"normal", state:states[0], workId:"work-1", agentId:"antigravity" },
    { id:"review", name:"Walk through it", type:"review", isChecking:true, state:states[1], workId:states[1] === "next" ? "" : "work-2", agentId:"claude" },
    { id:"fix", name:"Fix what the walk-through found", type:"normal", fixes:"review", state:"next", workId:"" },
  ], ...more });
  const sent = { ...ask(1, "Give the menu a new look"), workflow:null };
  const line = (workflow, stations) => ({ ...taskOf([sent, ...stations]), status:workflow.state === "running" ? "working" : "done", workflow });
  const making = openTask(line(flow(["running", "next"]), [work(1, [], { state:"active", out:"" })]));
  assert.equal(making.column(), null, "nothing is made yet, so nothing stands there");
  const checking = openTask(line(flow(["done", "running"]), [work(1, [pageOut("menu.html")]), work(2, [], { state:"active", out:"" })]));
  assert.equal(checking.stage()?.dataset.key, file("menu.html"));
  assert.equal(checking.document.querySelector("#lpResult [data-act='all-reviewed'], #lpResult .rp-signoff .is-ask"), null, "there is nothing to sign off while it is at work");
  // Pages a checking step made for itself are not the result.
  const proof = openTask(line(flow(["done", "done"]), [work(1, [pageOut("menu.html")]), work(2, [pageOut("walk-notes.html")])]));
  assert.equal(proof.stage()?.dataset.key, file("menu.html"));
  // A second request that has made nothing yet leaves the first one's page standing.
  const again = openTask({ ...taskOf([ask(1, "Make the pickup page"), work(1, [pageOut("first.html")]), ask(2, "Make it warmer"), work(2, [], { state:"active", out:"" })]), status:"working" });
  assert.equal(again.stage()?.dataset.key, file("first.html"));
});

test("everything the request made can be picked, and the pick stays through a repaint", () => {
  const ui = openTask(taskOf([ask(1, "Two looks"), work(1, [pageOut("calm.html"), pageOut("bold.html")])]));
  const picks = () => [...ui.column().querySelectorAll(".rp-pick")];
  assert.deepEqual(picks().map(b => [b.dataset.path, b.getAttribute("aria-pressed")]), [[file("calm.html"), "true"], [file("bold.html"), "false"]]);
  ui.act("result-pick", { path:file("bold.html") });
  ui.paint();
  assert.equal(ui.stage().dataset.key, file("bold.html"));
  assert.deepEqual(picks().map(b => b.getAttribute("aria-pressed")), ["false", "true"]);
  const one = openTask(taskOf([ask(1, "One look"), work(1, [pageOut("calm.html")])]));
  assert.equal(one.column().querySelectorAll(".rp-pick").length, 0, "one result needs no row to pick from");
});

test("a page written or asked for as a phone screen opens as a phone; anything else as a computer; you can change it", () => {
  const screen = ui => ui.stage().querySelector(".rp-screen").dataset.screen;
  const plain = openTask(taskOf([ask(1, "Make a dashboard"), work(1, [pageOut("board.html")])]));
  assert.equal(screen(plain), "computer");
  assert.equal(plain.page.classList.contains("is-result-phone"), false);
  const written = openTask(taskOf([ask(1, "Make the pickup page"), work(1, [pageOut("pickup.html", { phone:true })])]));
  assert.equal(screen(written), "phone");
  assert.ok(written.page.classList.contains("is-result-phone"), "a phone needs a narrow column");
  for (const words of ["Design the mobile app", "Make an iPhone screen for orders", "做一个手机端页面", "小程序首页"]) assert.equal(screen(openTask(taskOf([ask(1, words), work(1, [pageOut("a.html")])]))), "phone", words);
  assert.equal(screen(openTask(taskOf([ask(1, "Add a phone number to the form"), work(1, [pageOut("a.html")])]))), "computer");
  plain.act("result-screen", { screen:"phone" });
  plain.paint();
  assert.equal(screen(plain), "phone");
  assert.equal(plain.column().querySelector('[data-screen="phone"]').getAttribute("aria-pressed"), "true");
});

test("the server says which pages were written for a phone", () => {
  const docs = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-phone-page-"));
  try {
    fs.mkdirSync(path.join(docs, "files", SLUG), { recursive:true });
    const head = '<!doctype html><meta name="viewport" content="width=device-width"><title>Pickup</title>';
    const pages = {
      "grows.html":[`${head}<style>main{padding:16px}@media (min-width:700px){main{padding:40px}}</style>`, true],
      "narrow.html":[`${head}<style>body { margin:0 auto; max-width: 430px }</style>`, true],
      "shrinks.html":[`${head}<style>main{padding:40px}@media (max-width:700px){main{padding:16px}}</style>`, false],
      "both.html":[`${head}<style>@media (min-width:1200px){a{b:c}}@media (max-width:700px){a{b:c}}</style>`, false],
      "wide.html":[`${head}<style>body{max-width:1200px}.card{max-width:400px}</style>`, false],
      "no-viewport.html":["<!doctype html><title>Old</title><style>@media (min-width:700px){a{b:c}}</style>", false],
    };
    for (const [name, [html]] of Object.entries(pages)) fs.writeFileSync(path.join(docs, file(name)), html);
    const read = () => workOutputs({ detail:`works/${SLUG}/work-1.md`, result:{ text:"", links:Object.keys(pages).map(name => ({ name, href:`../../${file(name)}` })) }, docs, self:SLUG, exists:rel => fs.existsSync(path.join(docs, rel)) }).outputs;
    for (const o of read()) assert.equal(Boolean(o.phone), pages[path.basename(o.path)][1], o.path);
    assert.equal(read()[0].title, "Pickup", "its own title is still read");
    // A page is read again as soon as it is another one.
    fs.writeFileSync(path.join(docs, file("grows.html")), `${head}<style>main{padding:4px}</style>`);
    assert.equal(Boolean(read().find(o => o.path.endsWith("grows.html")).phone), false);
  } finally { fs.rmSync(docs, { recursive:true, force:true }); }
});

test("it needs room: a narrow page, a small window, a study Task and an embedded page keep the previews in the conversation", () => {
  const line = () => taskOf([ask(1, "Make the pickup page"), work(1, [pageOut("pickup.html")])]);
  const inPlace = ui => Boolean(ui.document.querySelector(`#lt-task-ask-1 .lt-page-thumb[data-path="${file("pickup.html")}"]`));
  for (const [name, options, change] of [["narrow page", { wide:900 }], ["small window", { windowWide:1100 }], ["not laid out", { wide:0 }], ["embedded", { extra:{ EMBED:true } }], ["study", {}, l => { l.pageType = "study"; }]]) {
    const l = line(); change?.(l);
    const ui = openTask(l, options);
    assert.equal(ui.column(), null, name);
    assert.equal(ui.page.classList.contains("has-result") || ui.page.classList.contains("can-result"), false, name);
    if (!change && name !== "embedded") assert.ok(inPlace(ui), `${name}: the preview is in the conversation`);
  }
});

test("it comes and goes with the room, without a timer that runs on", async () => {
  const ui = openTask(taskOf([ask(1, "Make the pickup page"), work(1, [pageOut("pickup.html")])]));
  assert.ok(ui.column());
  ui.resize(800); await soon(200);
  assert.equal(ui.column(), null);
  ui.resize(1200); await soon(200);
  assert.ok(ui.column());
  const made = ui.column();
  ui.resize(1240); await soon(200);
  assert.equal(ui.column(), made, "more of the same room draws nothing again");
});

test("closing it is remembered, puts the preview back, and leaves a way to bring it back", () => {
  const line = taskOf([ask(1, "Make the pickup page"), work(1, [pageOut("pickup.html")])]);
  const ui = openTask(line);
  const preview = () => ui.document.querySelector(`#lt-task-ask-1 .lt-page-thumb[data-path="${file("pickup.html")}"]`);
  ui.act("result-close");
  assert.equal(ui.column(), null);
  assert.ok(ui.page.classList.contains("can-result"));
  assert.ok(preview(), "what it made is in the conversation again");
  assert.equal(ui.store.get("penecho.resultClosed"), "1");
  assert.equal(openTask(line, { kept:{ "penecho.resultClosed":"1" } }).column(), null, "the next Task opens without it");
  ui.act("result-show");
  assert.ok(ui.column());
  assert.equal(preview(), null);
  assert.equal(ui.store.has("penecho.resultClosed"), false);
});

test("the sign-off at its foot asks once, and can be taken back", () => {
  const made = [pageOut("pickup.html")];
  const pill = ui => ui.column().querySelector(".rp-pill");
  const open = openTask(taskOf([ask(1, "Make it"), work(1, made)]), { extra:{ canMarkReviewed:() => true, lineWorking:() => false } });
  assert.equal(pill(open).dataset.act, "all-reviewed");
  assert.match(pill(open).textContent, /To review/);
  const done = openTask(taskOf([ask(1, "Make it"), work(1, made, { reviewed:true })]), { extra:{ lineWorking:() => false } });
  assert.equal(pill(done).dataset.act, "lt-unreview-line");
  assert.equal(pill(done).dataset.steps, "work-1");
  assert.ok(pill(done).classList.contains("is-done"));
  const busy = openTask(taskOf([ask(1, "Make it"), work(1, made)]), { extra:{ lineWorking:() => true } });
  assert.equal(pill(busy), null, "nothing to sign off while it works");
});

test("a deck shows a place for every slide, and any of them opens the deck", async () => {
  const deck = { source:file("deck.penecho.json"), path:file("deck.png"), title:"Autumn menu", slides:3, mtime:100 };
  const slides = [1, 2, 3].map(n => ({ title:`Slide ${n}`, html:"<p>x</p>", deck:{} }));
  const asked = [];
  const line = taskOf([ask(1, "Make a deck"), work(1, [{ kind:"picture", path:deck.path, title:"Autumn menu" }])]);
  const ui = openTask(line, { pictures:[deck], extra:{ api:async url => { asked.push(url); return { source:deck.source, title:deck.title, slides }; } } });
  assert.equal(ui.stage().dataset.kind, "deck");
  const places = () => [...ui.stage().querySelectorAll('[data-act="open-deck"]')];
  assert.equal(places().length, 3, "the places are there before the slides are");
  await soon();
  assert.deepEqual(places().map(el => el.dataset.canvas), Array(3).fill(deck.source));
  assert.match(ui.stage().textContent, /Slide 1.*Slide 2.*Slide 3/s);
  const reads = asked.filter(url => /canvas-slides/.test(url)).length;
  ui.paint(); ui.paint(); await soon();
  assert.equal(asked.filter(url => /canvas-slides/.test(url)).length, reads, "a repaint reads the deck once");
});

test("a page runs shut off from PenEcho, and a newer one takes its place once it is there", async () => {
  const line = taskOf([ask(1, "Make the pickup page"), work(1, [pageOut("pickup.html")])]);
  const ui = openTask(line);
  await soon();
  const frames = () => [...ui.stage().querySelectorAll("iframe")];
  const [first] = frames();
  assert.equal(first.getAttribute("sandbox"), "allow-scripts");
  assert.equal(first.getAttribute("referrerpolicy") || first.referrerPolicy, "no-referrer");
  const loaded = frame => frame.dispatchEvent(new ui.context.window.Event("load"));
  loaded(first);
  ui.paint(); ui.paint(); await soon();
  assert.deepEqual(frames(), [first], "a repaint keeps the running page");
  ui.proj.files.find(f => f.path === file("pickup.html")).mtime = 200;
  ui.paint(); await soon();
  assert.equal(frames().length, 2, "the newer one loads behind the one on show");
  assert.ok(frames()[0] === first && first.classList.contains("is-on"));
  loaded(frames()[1]);
  assert.equal(frames().length, 1);
  assert.notEqual(frames()[0], first);
});

test("leaving the Task stops what it was drawing", () => {
  const ui = openTask(taskOf([ask(1, "Make the pickup page"), work(1, [pageOut("pickup.html")])]));
  let stopped = 0;
  ui.context.stopped = () => { stopped++; };
  vm.runInContext("RESULT_PANE.wall = { stop:stopped }", ui.context);
  ui.context.unmountLine();
  assert.equal(stopped, 1);
});
