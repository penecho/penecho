"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// Part 4 of the Study Task: the Study panel (Canvases & pages, Practice), the Hints first chip, the folded tail row,
// the hint fold in Markdown, the Chinese words and the build order. study.js is loaded beside the real line.js,
// markdown.js and composer.js, with the network, the Canvas and the lightbox replaced by recorders.
const ROOT = path.join(__dirname, "../..");
const read = rel => require("../helpers/source.js").source(rel);

function fixture({ pageType = "study", hints = false, readOnly = false, archived = false } = {}) {
  const files = [
    { path:"files/calc/a.png", mtime:100, size:10 },
    { path:"files/calc/a.penecho.json", mtime:100, size:10 },
    { path:"files/calc/b.png", mtime:200, size:10 },
    { path:"files/calc/b.penecho.json", mtime:200, size:10 },
    { path:"files/calc/b.explorer.html", kind:"page", mtime:210, size:10, title:"Cone explorer" },
    { path:"files/calc/lesson.html", kind:"page", mtime:300, size:10, title:"Lesson" },
    { path:"files/calc/quiz.html", kind:"page", mtime:150, size:10, title:"Quiz" },
    { path:"files/calc/deck.slide-1.html", kind:"page", mtime:400, size:10 },
  ];
  const pictures = [
    { path:"files/calc/a.png", source:"files/calc/a.penecho.json", title:"Chain rule tree", hasPicture:true },
    { path:"files/calc/b.png", source:"files/calc/b.penecho.json", title:"Cone", hasPicture:true },
  ];
  const line = {
    id:"calc", slug:"calc", title:"Related rates", pageType, hints, archived, closed:false, topicPath:"lines/calc.md", activitySeq:1,
    pictures:[{ path:"files/calc/a.png", title:"Chain rule tree" }, { path:"files/calc/b.png", title:"Cone" }, { path:"files/calc/a.png", title:"again" }, { path:"files/calc/missing.png", title:"Gone" }],
    stations:[
      { id:"w1", kind:"work", state:"done", outputs:[{ kind:"page", path:"files/calc/quiz.html" }, { kind:"picture", path:"files/calc/b.png" }, { kind:"page", path:"files/calc/deck.slide-1.html" }] },
      { id:"w2", kind:"work", state:"done", outputs:[{ kind:"page", path:"files/calc/lesson.html" }, { kind:"page", path:"files/calc/quiz.html" }, { kind:"page", path:"src/app.html", code:true }] },
    ],
    ask:{ files:[] },
  };
  const proj = { id:"p1", name:"Calc", rev:"r1", readOnly, lines:[line], landed:[], backlog:[], files, pictures };
  return { proj, line };
}

function load(opts = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="linePage"><aside class="lp-study" id="lpStudy"></aside><div class="lp-dock"><form class="composer" data-comp="line-p1-calc" data-on="step"><textarea class="cmp-input"></textarea></form></div></div></body></html>');
  const { proj, line } = fixture(opts);
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const calls = { api:[], act:[], lightbox:[], canvas:[], drawing:[], toast:[], focus:0 };
  const replies = { get:[], post:[] };
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    // The panel's refresh timer must not keep the test process alive.
    setTimeout:(fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask,
    addEventListener:() => {}, removeEventListener:() => {},
    navigator:{ platform:"MacIntel", userAgent:"test" }, innerWidth:1440, innerHeight:900, localStorage:{ getItem:() => null, setItem:() => {} }, sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    CSS:{ escape:s => String(s) },
    S:{ route:{ view:"line", line:line.id }, docs:{}, comp:{}, cur:proj.id, data:{ [proj.id]:proj } },
    ACT:{}, SEND:{}, LINE_STATUS, HOSTED:false, EMBED:false,
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:id => `<span class="av">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    uid:(p = "x") => p + Math.random().toString(36).slice(2, 8),
    agentInfo:id => ({ id, name:id || "Agent" }),
    project:() => proj,
    allLines:p => [...(p?.lines || []), ...(p?.landed || []), ...(p?.backlog || [])],
    lineById:(p, id) => (p?.lines || []).find(l => l.id === id),
    pathFor:id => `/projects/${encodeURIComponent(id)}`,
    fileEntry:(p, rel) => (p?.files || []).find(f => f.path === rel),
    fileUrl:(p, rel) => `/api/lines/projects/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/projects/${p.id}/file?path=${encodeURIComponent(rel)}`,
    canvasByPath:(p, rel) => p?.pictures?.find(c => c.path === rel || c.source === rel),
    docByPath:() => null,
    pptDownloadButton:() => "",
    lineOfDoc:() => null,
    statusDots:() => "",
    loadState:async () => {},
    saveDoc:async () => ({}),
    render:() => {},
    refreshAfterChange:() => {},
    toast:msg => calls.toast.push(String(msg)),
    canvasUrl:(p, o) => `canvas:${o.source}|${o.doc || ""}`,
    openCanvasPage:(url, from) => { calls.canvas.push(url); },
    openLightbox:(p, target, o = {}) => { calls.lightbox.push({ target, list:o.list }); },
    api:async (url, o = {}) => {
      const method = o.method || "GET";
      calls.api.push({ url, method, body:o.body });
      const queue = method === "GET" ? replies.get : replies.post;
      const next = queue.length ? queue.shift() : { dueCount:0, cardCount:0, due:[], decks:[], mistakes:[], resolved:[] };
      if (next instanceof Error) throw next;
      return JSON.parse(JSON.stringify(next));
    },
    act:async (l, verb, body) => { calls.act.push({ line:l.id, verb, body }); return {}; },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("apps/web/lines/line.js"), context, { filename:"line.js" });
  vm.runInContext(read("apps/web/lines/markdown.js"), context, { filename:"markdown.js" });
  vm.runInContext(read("apps/web/lines/composer.js"), context, { filename:"composer.js" });
  vm.runInContext(read("apps/web/lines/study.js"), context, { filename:"study.js" });
  // What the box does after a change is drawn by the real page; here it is only counted.
  vm.runInContext("rememberBoxes = () => {}; focusBox = () => { __calls.focus++; }; openDrawing = async (p, form) => { __calls.drawing.push(form.dataset.comp); };", Object.assign(context, { __calls:calls }));
  const host = document.querySelector("#lpStudy");
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  const paint = async () => { const done = context.paintStudyPanel(proj, line, host); await done; await flush(); return host; };
  const click = el => { assert.ok(el, "button exists"); const fn = context.ACT[el.dataset.act]; assert.equal(typeof fn, "function", `ACT ${el.dataset.act}`); return fn(el); };
  const box = () => vm.runInContext('comp("line-p1-calc")', context);
  const plain = value => JSON.parse(JSON.stringify(value));
  return { context, document, proj, line, host, calls, replies, paint, click, box, flush, plain };
}

const DATA = {
  dueCount:2, cardCount:5,
  due:[{ id:"c1", front:"d/dx sin(x²)", back:"2x·cos(x²)", deck:"files/calc/cards.csv", box:0 }, { id:"c2", front:"V of a cone", back:"πr²h/3", deck:"files/calc/cards.csv", box:1 }],
  decks:[{ path:"files/calc/cards.csv", title:"cards", count:5 }],
  mistakes:[{ id:"m1", text:"Dropped the minus sign", fix:"Keep the sign when moving terms", work:"work-2", at:"2026-12-13 10:00" }],
  resolved:[{ id:"m0", text:"Forgot the inner derivative", fix:"Multiply by the inner derivative", work:"work-1", at:"2026-12-12 09:00" }],
};

test("the panel counts Canvases and pages, drops repeats and missing files, and puts the newest first", async () => {
  const { context, proj, line, host, paint, plain } = load();
  const items = plain(context.studyItems(proj, line));
  assert.deepEqual(items.canvases.map(x => x.path), ["files/calc/b.png", "files/calc/a.png"]);
  assert.deepEqual(items.pages.map(x => x.path), ["files/calc/lesson.html", "files/calc/b.explorer.html", "files/calc/quiz.html"]);
  await paint();
  const counts = [...host.querySelectorAll(".st-sec")].map(sec => [sec.querySelector("h3").textContent, sec.querySelector(".st-n").textContent, sec.querySelectorAll(".st-card").length]);
  assert.deepEqual(counts, [["Canvases", "2", 2], ["Pages", "3", 3]]);
  assert.equal(host.querySelector('[data-act="study-tab"][data-tab="materials"] .st-n').textContent, "5");
});

test("clicking a preview opens the Canvas or the page; Peek is its own button and goes round every picture", async () => {
  const { host, paint, click, calls, context } = load();
  await paint();
  const canvasPv = host.querySelector('.st-card[data-path="files/calc/b.png"] .st-pv');
  assert.equal(canvasPv.dataset.act, "open-canvas");
  assert.equal(canvasPv.dataset.canvas, "files/calc/b.penecho.json");
  assert.equal(canvasPv.dataset.doc, "lines/calc.md");
  click(canvasPv);
  assert.deepEqual(calls.canvas, ["canvas:files/calc/b.penecho.json|lines/calc.md"]);
  assert.equal(calls.lightbox.length, 0, "a click on the picture is not a Peek");

  const pagePv = host.querySelector('.st-card[data-path="files/calc/lesson.html"] .st-pv');
  assert.equal(pagePv.dataset.act, "open-page");
  assert.equal(pagePv.dataset.path, "files/calc/lesson.html");
  assert.ok(pagePv.querySelector(".fl-page-preview"), "a page shows its live preview");
  assert.equal(host.querySelector('.st-card[data-path="files/calc/lesson.html"] [data-act="study-peek"]'), null, "a page with no picture has no Peek");
  const explorer = host.querySelector('.st-card[data-path="files/calc/b.explorer.html"]');
  assert.ok(explorer.querySelector('[data-act="study-peek"]'), "a page drawn on a Canvas can be peeked at");

  click(host.querySelector('.st-card[data-path="files/calc/a.png"] [data-act="study-peek"]'));
  assert.equal(calls.lightbox.length, 1);
  assert.equal(calls.lightbox[0].target, "files/calc/a.png");
  assert.deepEqual([...calls.lightbox[0].list], ["files/calc/b.png", "files/calc/a.png"]);
  assert.equal(calls.canvas.length, 1, "Peek opens nothing");
  assert.equal(typeof context.ACT["open-page"], "function");
});

test("Refer puts the Canvas or the page in the Task's box with its path, and the Canvas with its source", async () => {
  const { host, paint, click, box, calls, plain } = load();
  await paint();
  click(host.querySelector('.st-card[data-path="files/calc/b.png"] [data-act="study-refer"]'));
  click(host.querySelector('.st-card[data-path="files/calc/lesson.html"] [data-act="study-refer"]'));
  click(host.querySelector('.st-card[data-path="files/calc/b.png"] [data-act="study-refer"]'));
  const files = plain(box().files.map(f => ({ path:f.path, source:f.source || "" })));
  assert.deepEqual(files, [{ path:"files/calc/b.png", source:"files/calc/b.penecho.json" }, { path:"files/calc/lesson.html", source:"" }]);
  assert.ok(calls.focus >= 2, "the box is drawn again with what was added");
  assert.equal(calls.api.filter(c => c.method === "POST").length, 0, "nothing is sent");
});

test("read only: Open and Peek still work, Refer, grading, Practise, fixes and the Hints chip do not", async () => {
  const { host, paint, replies, context, proj, line } = load({ readOnly:true });
  replies.get.push(DATA);
  await paint();
  assert.ok(host.querySelector(".st-pv:not([disabled])"));
  assert.ok(host.querySelector('[data-act="study-peek"]:not([disabled])'));
  for (const b of host.querySelectorAll('[data-act="study-refer"]')) assert.ok(b.disabled, "Refer is off");
  context.ACT["study-tab"](host.querySelector('[data-act="study-tab"][data-tab="practice"]'));
  await new Promise(r => setTimeout(r, 0));
  context.ACT["study-flip"](host.querySelector('[data-act="study-flip"]'));
  for (const sel of ['[data-act="study-grade"]', '[data-act="study-practise"]', '[data-act="study-fix"]', '[data-act="study-check"]']) {
    const all = host.querySelectorAll(sel);
    assert.ok(all.length, `${sel} shows`);
    for (const b of all) assert.ok(b.disabled, `${sel} is off`);
  }
  const chip = parseHTML(`<div>${context.studyLineBoxChipHTML(proj, line)}</div>`).document.querySelector("button");
  assert.ok(chip.disabled);
});

test("Practice: GET study once per Work, cards flip and POST their grade, mistakes Practise into the box or are marked fixed", async () => {
  const { host, paint, replies, calls, click, box, line, context, flush, plain } = load();
  replies.get.push(DATA);
  await paint();
  assert.deepEqual(calls.api.map(c => [c.method, c.url]), [["GET", "/projects/p1/topics/calc/study"]]);
  assert.equal(host.querySelector('[data-act="study-tab"][data-tab="practice"] .st-n').textContent, "2", "the real due count shows on the tab");
  click(host.querySelector('[data-act="study-tab"][data-tab="practice"]'));
  await flush();
  assert.equal(calls.api.length, 1, "the answer is kept for this Work");
  assert.equal(host.querySelector(".st-due-n").textContent, "2");
  assert.equal(host.querySelector(".st-fc-front").textContent, "d/dx sin(x²)");
  assert.equal(host.querySelector(".st-fc-back"), null, "the back stays hidden until flipped");
  assert.equal(host.querySelector('[data-act="study-grade"]'), null);
  click(host.querySelector('[data-act="study-flip"]'));
  assert.equal(host.querySelector(".st-fc-back").textContent, "2x·cos(x²)");
  assert.deepEqual([...host.querySelectorAll('[data-act="study-grade"]')].map(b => b.dataset.grade), ["again", "good", "easy"]);
  replies.post.push({ ...DATA, dueCount:1, due:DATA.due.slice(1) });
  await click(host.querySelector('[data-act="study-grade"][data-grade="good"]'));
  await flush();
  const grade = calls.api.find(c => c.method === "POST");
  assert.equal(grade.url, "/projects/p1/topics/calc/study");
  assert.equal(grade.body.grade.card, "c1");
  assert.equal(grade.body.grade.grade, "good");
  assert.match(grade.body.grade.requestId, /\S{6,}/);
  assert.equal(host.querySelector(".st-due-n").textContent, "1");
  assert.equal(host.querySelector(".st-fc-front").textContent, "V of a cone", "the next card shows its front");

  box().text = "my draft";
  click(host.querySelector('.st-mis[data-id="m1"] [data-act="study-practise"]'));
  assert.equal(box().text, "my draft\n\nGive me three problems that test this mistake: Dropped the minus sign");
  replies.post.push({ ...DATA, mistakes:[], resolved:[...DATA.resolved, DATA.mistakes[0]] });
  await click(host.querySelector('.st-mis[data-id="m1"] [data-act="study-fix"]'));
  await flush();
  const posts = plain(calls.api.filter(c => c.method === "POST").map(c => c.body));
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], { mistake:{ id:"m1", fixed:true } });
  assert.equal(host.querySelector('.st-mis[data-id="m1"] [data-act="study-fix"]'), null);
  assert.equal(host.querySelectorAll(".st-fixed .st-mis").length, 2, "fixed mistakes stay in the history");

  // A new Work (activitySeq) reads again; the same Work does not.
  await paint();
  assert.equal(calls.api.filter(c => c.method === "GET").length, 1);
  line.activitySeq = 2;
  replies.get.push(DATA);
  await paint();
  assert.equal(calls.api.filter(c => c.method === "GET").length, 2);
  assert.equal(context.studyDocked(line), true);
});

test("Practice with nothing yet: Make flashcards and Check my solution fill the box and send nothing; a failed read can be retried", async () => {
  const { host, paint, replies, calls, click, box, flush } = load();
  replies.get.push(Object.assign(new Error("PenEcho is not answering."), { offline:true }));
  await paint();
  click(host.querySelector('[data-act="study-tab"][data-tab="practice"]'));
  await flush();
  const retry = host.querySelector('[data-act="study-retry"]');
  assert.ok(retry, "a failed read offers Try again");
  assert.match(host.querySelector(".st-err").textContent, /not answering/);
  replies.get.push({ dueCount:0, cardCount:0, due:[], decks:[], mistakes:[], resolved:[] });
  await click(retry);
  await flush();
  assert.equal(calls.api.filter(c => c.method === "GET").length, 2);
  assert.ok(host.querySelector('[data-act="study-make-cards"]'), "the empty Practice still offers flashcards");
  box().text = "half a thought";
  click(host.querySelector('[data-act="study-make-cards"]'));
  assert.match(box().text, /^half a thought\n\nMake flashcards/);
  assert.match(box().text, /Related rates/);
  assert.match(box().text, /front,back/);
  assert.match(box().text, /files\/calc\//);
  click(host.querySelector('[data-act="study-check"]'));
  assert.match(box().text, /Check my solution/);
  assert.deepEqual(calls.drawing, ["line-p1-calc"], "a new Canvas opens for the Task's box");
  assert.equal(calls.api.filter(c => c.method === "POST").length, 0, "nothing is sent until you send it");
});

test("Hints first chip shows only on a study Task, follows l.hints and POSTs the switch", async () => {
  const { context, proj, line, calls, document, plain } = load({ hints:true });
  const html = context.studyLineBoxChipHTML(proj, line);
  document.body.insertAdjacentHTML("beforeend", `<div id="chip">${html}</div>`);
  const chip = document.querySelector("#chip button");
  assert.equal(chip.dataset.act, "study-hints");
  assert.equal(chip.getAttribute("aria-pressed"), "true");
  assert.match(chip.textContent, /Hints first/);
  await context.ACT["study-hints"](chip);
  assert.deepEqual(plain(calls.act), [{ line:"calc", verb:"study", body:{ hints:false } }]);
  const other = load({ pageType:"", hints:true });
  assert.equal(other.context.studyLineBoxChipHTML(other.proj, other.line), "");
  line.hints = false;
  assert.match(context.studyLineBoxChipHTML(proj, line), /aria-pressed="false"/);
});

test("a default Task is untouched: not docked, no chip, no tail row, no panel", async () => {
  const { context, proj, line, host, calls } = load({ pageType:"" });
  assert.equal(context.studyDocked(line), false);
  assert.equal(context.studyDocked({ pageType:"default" }), false);
  assert.equal(context.studyDocked(null), false);
  assert.equal(context.studyLineBoxChipHTML(proj, line), "");
  assert.equal(context.studyTailSummaryHTML(proj, line, { next:"<p>Next</p>", review:"<p>Review</p>" }), "");
  host.innerHTML = "<p>old</p>";
  await context.paintStudyPanel(proj, line, host);
  assert.equal(host.innerHTML, "");
  assert.equal(calls.api.length, 0);
});

test("the tail of a study Task folds Next and Review into one row that opens to them as they were", () => {
  const { context, proj, line, document } = load();
  const html = context.studyTailSummaryHTML(proj, line, { next:'<section class="lp-next">Next step</section>', review:'<section class="lp-review-all">Review all</section>' });
  document.body.insertAdjacentHTML("beforeend", `<div id="tail">${html}</div>`);
  const row = document.querySelector('#tail [data-act="study-tail"]');
  assert.equal(row.getAttribute("aria-expanded"), "false");
  assert.match(row.textContent, /Show details/);
  const body = document.querySelector("#tail .st-tail-body");
  assert.ok(body.hasAttribute("hidden"));
  assert.ok(body.querySelector(".lp-next") && body.querySelector(".lp-review-all"));
  context.ACT["study-tail"](row);
  assert.equal(row.getAttribute("aria-expanded"), "true");
  assert.ok(!body.hasAttribute("hidden"));
  assert.match(context.studyTailSummaryHTML(proj, line, { next:"<p>n</p>", review:"" }), /aria-expanded="true"/, "the row stays open when drawn again");
  assert.equal(context.studyTailSummaryHTML(proj, line, { next:"", review:"" }), "");
});

test("Markdown folds the Full solution of a hints answer, renders inside it, and escapes every other HTML", () => {
  const { context, document, proj } = load();
  const answer = "Hint: start with the chain rule.\n\n<details><summary>Full solution</summary>\n\n**Step 1** differentiate\n\n- a\n- b\n\n<script>alert(1)</script>\n</details>\n\nThat is all.";
  const view = document.createElement("div");
  for (const html of [context.wordsMd(answer, proj, { hints:true }), context.hintFoldHTML(answer, t => context.sayHTML(t), { on:true })]) {
    view.innerHTML = html;
    const fold = view.querySelector("details.md-fold");
    assert.ok(fold, "the solution is folded");
    assert.equal(fold.hasAttribute("open"), false);
    assert.equal(fold.querySelector("summary").textContent.trim(), "Full solution");
    assert.ok(fold.querySelector("strong"), "Markdown inside the fold is rendered");
    assert.equal(fold.querySelectorAll("li").length, 2);
    assert.equal(view.querySelector("script"), null, "no script element");
    assert.match(fold.textContent, /<script>alert\(1\)<\/script>/, "the script stays as text");
    assert.match(view.textContent, /Hint: start with the chain rule/);
    assert.ok(!fold.textContent.includes("Hint: start"), "the hint stays outside the fold");
    assert.ok(!fold.textContent.includes("That is all"), "words after the fold stay outside it");
  }
  // Without Hints first for that Work, the same words are only text.
  view.innerHTML = context.wordsMd(answer, proj);
  assert.equal(view.querySelector("details"), null);
  assert.match(view.textContent, /<details><summary>Full solution<\/summary>/);
  view.innerHTML = context.hintFoldHTML(answer, t => context.sayHTML(t), { on:false });
  assert.equal(view.querySelector("details"), null);
  // A summary cannot carry HTML in.
  view.innerHTML = context.hintFoldHTML('<details><summary><img src=x onerror="alert(1)">Answer</summary>\nx = 2\n</details>', t => context.sayHTML(t), { on:true });
  assert.equal(view.querySelector("img"), null);
  assert.match(view.querySelector("summary").textContent, /<img src=x onerror="alert\(1\)">Answer/);
  // Inside a code block it is code, not a fold.
  view.innerHTML = context.hintFoldHTML("```html\n<details><summary>Full solution</summary>\nx\n</details>\n```", t => context.sayHTML(t), { on:true });
  assert.equal(view.querySelector("details"), null);
  // Nested folds open one at a time.
  view.innerHTML = context.hintFoldHTML("<details>\n<summary>Part a</summary>\nA\n<details><summary>Check</summary>\nB\n</details>\n</details>", t => context.sayHTML(t), { on:true });
  assert.equal(view.querySelectorAll("details.md-fold").length, 2);
  assert.equal(view.querySelector("details.md-fold details.md-fold summary").textContent.trim(), "Check");
});

test("a solution still streaming, or one left open, stays folded so the answer does not show early", () => {
  const { context, document } = load();
  const view = document.createElement("div");
  view.innerHTML = context.hintFoldHTML("Hint: try u = x².\n\n<details><summary>Full solution</summary>\n\nThe answer is 2x·cos(x²", t => context.sayHTML(t), { on:true, live:true });
  const fold = view.querySelector("details.md-fold");
  assert.ok(fold && !fold.hasAttribute("open"));
  assert.ok(fold.classList.contains("is-partial"));
  assert.ok(!view.textContent.replace(fold.textContent, "").includes("2x·cos"), "nothing of the solution shows outside the fold");
  // A tag cut in half while streaming is not shown either.
  view.innerHTML = context.hintFoldHTML("Hint: try u = x².\n\n<deta", t => context.sayHTML(t), { on:true, live:true });
  assert.ok(!view.textContent.includes("<deta"));
  // Missing <summary>: folded under the usual label, the words kept.
  view.innerHTML = context.hintFoldHTML("<details>\nx = 2\n</details>", t => context.sayHTML(t), { on:true });
  assert.equal(view.querySelector("details.md-fold summary").textContent.trim(), "Full solution");
  assert.match(view.querySelector("details.md-fold").textContent, /x = 2/);
});

test("a hint on the same line as <details> shows, and the solution stays folded, live and after the Work ends", () => {
  const { context, document, proj } = load();
  const view = document.createElement("div");
  const answer = "Hint: isolate x first. <details><summary>Full solution</summary>x = 42</details>";
  const ended = [
    context.wordsMd(answer, proj, { hints:true }),
    context.hintFoldHTML(answer, t => context.sayHTML(t), { on:true }),
    context.hintFoldHTML(answer, t => context.sayHTML(t), { on:true, live:true }),
  ];
  for (const html of ended) {
    view.innerHTML = html;
    const fold = view.querySelector("details.md-fold");
    assert.ok(fold, "the solution is folded");
    assert.equal(fold.hasAttribute("open"), false, "folded by default");
    assert.equal(fold.querySelector("summary").textContent.trim(), "Full solution");
    assert.match(fold.textContent, /x = 42/);
    const outside = view.textContent.replace(fold.textContent, "");
    assert.match(outside, /Hint: isolate x first\./, "the words before <details> are the hint");
    assert.ok(!outside.includes("x = 42"), "the answer does not show outside the fold");
    assert.ok(!view.textContent.includes("<details>"), "the tag is not shown as text");
  }
  // While streaming: the same line with the fold still open, and with the tag cut in half.
  view.innerHTML = context.hintFoldHTML("Hint: isolate x first. <details><summary>Full solution</summary>x = 4", t => context.sayHTML(t), { on:true, live:true });
  const live = view.querySelector("details.md-fold");
  assert.ok(live && !live.hasAttribute("open") && live.classList.contains("is-partial"));
  assert.ok(!view.textContent.replace(live.textContent, "").includes("x = 4"));
  assert.match(view.textContent, /Hint: isolate x first\./);
  view.innerHTML = context.hintFoldHTML("Hint: isolate x first. <deta", t => context.sayHTML(t), { on:true, live:true });
  assert.match(view.textContent, /Hint: isolate x first\./);
  assert.ok(!view.textContent.includes("<deta"), "a half tag after the hint is not shown");
  // Words after the fold on its own line stay outside it.
  view.innerHTML = context.hintFoldHTML("Try the chain rule. <details><summary>Full solution</summary>x = 42</details> Then check.", t => context.sayHTML(t), { on:true });
  assert.ok(!view.querySelector("details.md-fold").textContent.includes("Then check"));
  assert.match(view.textContent, /Then check\./);
  // Still text: without Hints first, inside a code block, and inside inline code.
  view.innerHTML = context.wordsMd(answer, proj);
  assert.equal(view.querySelector("details"), null);
  view.innerHTML = context.hintFoldHTML("```\nHint " + "<details><summary>S</summary>x</details>\n```", t => context.sayHTML(t), { on:true });
  assert.equal(view.querySelector("details"), null);
  view.innerHTML = context.hintFoldHTML("Write `<details>` to fold. And <b>bold</b> stays text.", t => context.sayHTML(t), { on:true });
  assert.equal(view.querySelector("details"), null);
  assert.equal(view.querySelector("b"), null);
});

// Practice data goes stale with time: a card graded Again falls due minutes later with no new Work.
function fakeClock(context) {
  const clock = { now:Date.UTC(2026, 11, 14, 9, 0, 0), timers:[], id:0 };
  const RealDate = Date;
  context.Date = class extends RealDate { static now() { return clock.now; } };
  context.setTimeout = (fn, ms = 0) => { const id = ++clock.id; clock.timers.push({ id, fn, at:clock.now + Math.max(0, Number(ms) || 0) }); return id; };
  context.clearTimeout = id => { clock.timers = clock.timers.filter(t => t.id !== id); };
  clock.pending = () => clock.timers.length;
  clock.advance = ms => {
    const end = clock.now + ms;
    for (;;) {
      const t = clock.timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!t) break;
      clock.timers = clock.timers.filter(x => x !== t);
      clock.now = Math.max(clock.now, t.at);
      t.fn();
    }
    clock.now = end;
  };
  return clock;
}
const ONE_CARD = { dueCount:1, cardCount:1, due:[DATA.due[0]], decks:DATA.decks, mistakes:[], resolved:[] };
const NONE_DUE = { ...ONE_CARD, dueCount:0, due:[] };

test("Practice reads again when a graded card falls due, with no new Work and no grading", async () => {
  const { host, paint, replies, calls, click, context, flush } = load();
  const clock = fakeClock(context);
  replies.get.push(ONE_CARD);
  await paint();
  click(host.querySelector('[data-act="study-tab"][data-tab="practice"]'));
  await flush();
  click(host.querySelector('[data-act="study-flip"]'));
  replies.post.push(NONE_DUE);
  await click(host.querySelector('[data-act="study-grade"][data-grade="again"]'));
  await flush();
  assert.equal(host.querySelector(".st-due-n").textContent, "0");
  const gets = () => calls.api.filter(c => c.method === "GET").length;
  const before = gets();
  // 11 minutes later the server has the card due again.
  replies.get.push(ONE_CARD);
  clock.advance(11 * 60 * 1000);
  await flush(); await flush();
  assert.ok(gets() > before, "Practice was read again");
  assert.equal(host.querySelector(".st-due-n").textContent, "1", "the due card shows");
  assert.equal(host.querySelector('[data-act="study-tab"][data-tab="practice"] .st-n').textContent, "1");
  assert.ok(gets() - before <= 6, `no request storm (${gets() - before} reads in 11 minutes)`);
  // When the server says when the next card falls due, the read waits for that moment.
  replies.get.push({ ...NONE_DUE, nextDue:clock.now + 40 * 1000 });
  await context.ACT["study-retry"](host.querySelector('[data-act="study-flip"]'));
  await flush();
  const at = gets();
  replies.get.push(ONE_CARD);
  clock.advance(45 * 1000);
  await flush(); await flush();
  assert.equal(gets(), at + 1, "read once when the card fell due");
  assert.equal(host.querySelector(".st-due-n").textContent, "1");
});

test("entering the Practice tab reads again, without a spinner, and a failed refresh keeps the cards and offers Try again", async () => {
  const { host, paint, replies, calls, click, context, flush } = load();
  const clock = fakeClock(context);
  replies.get.push(NONE_DUE);
  await paint();
  const gets = () => calls.api.filter(c => c.method === "GET").length;
  const tab = name => host.querySelector(`[data-act="study-tab"][data-tab="${name}"]`);
  clock.advance(60 * 1000);
  replies.get.push(ONE_CARD);
  click(tab("practice"));
  assert.equal(host.querySelector(".st-loading"), null, "the old cards stay while it reads");
  assert.equal(host.querySelector(".st-due-n").textContent, "0");
  await flush();
  assert.equal(gets(), 2, "entering Practice read again");
  assert.equal(host.querySelector(".st-due-n").textContent, "1");
  // Going back and forth at once does not read each time.
  click(tab("materials")); click(tab("practice")); click(tab("materials")); click(tab("practice"));
  await flush();
  assert.equal(gets(), 2, "no read for every click");
  // A failed refresh keeps what was shown and offers Try again.
  clock.advance(60 * 1000);
  click(tab("materials"));
  replies.get.push(new Error("PenEcho is not answering."));
  click(tab("practice"));
  await flush();
  assert.equal(gets(), 3);
  assert.equal(host.querySelector(".st-due-n").textContent, "1", "the last cards stay");
  assert.ok(host.querySelector(".st-fc-front"), "the card is still there");
  const retry = host.querySelector('[data-act="study-retry"]');
  assert.ok(retry, "Try again is offered");
  replies.get.push(NONE_DUE);
  await click(retry);
  await flush();
  assert.equal(host.querySelector('[data-act="study-retry"]'), null, "the notice goes once it reads");
  assert.equal(host.querySelector(".st-due-n").textContent, "0");
  // Nothing reads in the background once the panel shows another Task.
  const quiet = gets();
  context.paintStudyPanel(context.project(), { id:"other", pageType:"default" }, host);
  clock.advance(30 * 60 * 1000);
  await flush();
  assert.equal(gets(), quiet, "no reads for a panel that is gone");
});

test("every new word has its Chinese, the Part 3 labels included", () => {
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  const store = { "penecho-language":"zh" };
  const ctx = { window, document, console, localStorage:{ getItem:k => store[k] ?? null, setItem:(k, v) => { store[k] = v; } }, setTimeout, clearTimeout, MutationObserver:undefined, addEventListener:() => {}, dispatchEvent:() => {}, CustomEvent:class {} };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("apps/web/lines/i18n.js"), ctx, { filename:"i18n.js" });
  const words = ["Study", "Show details", "Study page", "Canvases & pages", "Canvases", "Pages", "Practice", "Open", "Refer", "Peek", "Due today", "Show answer", "Again", "Easy", "Mistakes to fix", "Practise", "Mark fixed", "Make flashcards", "Check my solution", "Hints first", "Full solution", "Try again", "Nothing due now", "Could not load Practice.", "Could not refresh Practice.", "Canvases and pages made in this Task show here.", "No flashcards yet.", "No mistakes to fix.", "Close", "See all", "Fixed mistakes"];
  for (const w of words) assert.match(ctx.linesT(w), /[一-鿿]/, `${w} has Chinese`);
  assert.equal(ctx.linesT("Give me three problems that test this mistake: Dropped the minus sign"), "给我出三道题，专门检验这个错误：Dropped the minus sign");
  assert.match(ctx.linesT("Make flashcards for “Related rates”: about 10 cards on what this Task covers. Save them as a CSV with the header front,back in files/calc/."), /^为“Related rates”做闪卡/);
  assert.match(ctx.linesT("Check my solution on the attached Canvas: mark the first step that goes wrong and say how to fix it."), /[一-鿿]/);
});

test("the build lists study.css after line.css and study.js after line.js", () => {
  const { wholeFiles } = require("../../apps/web/outputs.cjs");
  for (const [built, end] of [["lines.css", "css"], ["lines.js", "js"]]) {
    const files = wholeFiles(built);
    assert.equal(files.indexOf(`apps/web/lines/study.${end}`), files.indexOf(`apps/web/lines/line.${end}`) + 1);
  }
  assert.ok(fs.existsSync(path.join(ROOT, "apps/web/lines/study.css")));
  const css = read("apps/web/lines/study.css");
  assert.match(css, /\.md-fold/);
  assert.match(css, /\.lp-study/);
});
