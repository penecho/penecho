require("../helpers/safety.js");
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "../..");
const readPublic = rel => require("../helpers/source.js").page(rel);

function extractBalanced(source, anchor) {
  const start = source.indexOf(anchor);
  assert.ok(start >= 0, `Could not find ${anchor}`);
  const braceStart = source.indexOf("{", start + anchor.length);
  assert.ok(braceStart >= 0, `Could not find opening brace after ${anchor}`);
  let depth = 0;
  let inSingle = false, inDouble = false, inTpl = false, escaped = false;
  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i], next = source[i + 1];
    if (escaped) { escaped = false; continue; }
    if (!inSingle && !inDouble && !inTpl) {
      if (ch === "/" && next === "/") { const nl = source.indexOf("\n", i + 2); i = nl < 0 ? source.length : nl; continue; }
      if (ch === "/" && next === "*") { const end = source.indexOf("*/", i + 2); i = end < 0 ? source.length : end + 1; continue; }
    }
    if (ch === "\\" && (inSingle || inDouble || inTpl)) { escaped = true; continue; }
    if (!inDouble && !inTpl && ch === "'") { inSingle = !inSingle; continue; }
    if (!inSingle && !inTpl && ch === '"') { inDouble = !inDouble; continue; }
    if (!inSingle && !inDouble && ch === "`") { inTpl = !inTpl; continue; }
    if (inSingle || inDouble || inTpl) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced block for ${anchor}`);
}

function makeFakeElement(id = "") {
  const attrs = new Map();
  let html = "";
  let buttons = [];
  const el = {
    id,
    hidden: true,
    dataset: {},
    attrs,
    get innerHTML() { return html; },
    set innerHTML(val) {
      html = String(val ?? "");
      buttons = [...html.matchAll(/<button\b[^>]*data-act="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)].map(m => ({
        act: m[1],
        text: m[2],
        disabled: false,
      }));
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    querySelectorAll(sel) { return sel === "button" ? buttons : []; },
  };
  return el;
}

function loadOfferHarness({ hosted = false, embed = null, lang = "en", apiImpl } = {}) {
  const pagesSrc = readPublic("pages.js");
  const stateSrc = readPublic("state.js");

  const chromeFn = extractBalanced(pagesSrc, "function chromeHTML()");
  const exampleConstsStart = pagesSrc.indexOf("const EXAMPLE_PROJECTS = [");
  const openExampleEnd = pagesSrc.indexOf("const LEGEND =", exampleConstsStart);
  assert.ok(exampleConstsStart >= 0 && openExampleEnd > exampleConstsStart, "Expected EXAMPLE_PROJECTS..ACT['open-example'] block");
  const offerBlock = pagesSrc.slice(exampleConstsStart, openExampleEnd);
  const loadProjectsFn = extractBalanced(stateSrc, "async function loadProjects({ first = false } = {})");

  const offerEl = makeFakeElement("examplesOffer");
  const toasts = [];
  const switched = [];
  let railRenders = 0;
  let translatedTrees = 0;
  let apiCalls = [];

  const ctx = {
    HOSTED: hosted,
    EMBED: embed,
    S: { projects: [], cur: null, newPage: false, quickStart: false, examplesOffer: null },
    ACT: {},
    stateRequest: 0,
    archiveSummaryFences: new Map(),
    sidebarRows: new WeakMap(),
    missingLinesChecked: new Map(),
    forgetMissingLine: () => {},
    window: {},
    $: sel => (sel === "#examplesOffer" ? offerEl : null),
    ic: (name, size) => `<svg data-ic="${name}" width="${size}"></svg>`,
    esc: s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])),
    brandMark: () => "<img alt=''>",
    projectsToggleHTML: () => "",
    summaryOf: id => ctx.S.projects.find(p => p.id === id),
    renderRail: () => { railRenders++; },
    toast: (msg, action) => { toasts.push({ msg, action: action || null }); },
    switchProject: async id => { switched.push(id); ctx.S.cur = id; },
    linesLang: () => lang,
    linesIsZh: () => lang === "zh",
    linesTranslateTree: el => {
      translatedTrees++;
      if (lang === "zh" && el.innerHTML) {
        el.innerHTML = el.innerHTML
          .replace("3 new example projects are ready", "3 个新的示例项目已就绪")
          .replace("Add new examples", "添加新示例")
          .replace("Not now", "暂不");
      }
    },
    api: async (url, opts) => {
      apiCalls.push({ url, opts: opts || {} });
      return apiImpl(url, opts || {});
    },
    setLang: next => { lang = next; },
  };
  vm.createContext(ctx);
  vm.runInContext(`${chromeFn}\n${offerBlock}\n${loadProjectsFn}`, ctx);

  return {
    ctx,
    offerEl,
    toasts,
    switched,
    apiCalls,
    get railRenders() { return railRenders; },
    get translatedTrees() { return translatedTrees; },
  };
}

test("chromeHTML places #examplesOffer inside .shell right after #projbar and before #view/#canvasStage (PE-1552)", () => {
  const { ctx } = loadOfferHarness({ apiImpl: async () => ({ projects: [] }) });
  const html = ctx.chromeHTML();
  const shellIdx = html.indexOf('<div class="shell">');
  const projbarIdx = html.indexOf('<div class="projbar" id="projbar"></div>');
  const offerIdx = html.indexOf('<div id="examplesOffer" class="ex-offer" role="region" aria-label="New example projects" hidden></div>');
  const viewIdx = html.indexOf('<main id="view" tabindex="-1"></main>');
  const canvasIdx = html.indexOf('<section id="canvasStage"');

  assert.ok(shellIdx >= 0, "shell exists");
  assert.ok(projbarIdx > shellIdx, "projbar inside shell");
  assert.equal(
    offerIdx,
    projbarIdx + '<div class="projbar" id="projbar"></div>'.length,
    "#examplesOffer must appear immediately after #projbar"
  );
  assert.ok(offerIdx < viewIdx && viewIdx < canvasIdx, "#examplesOffer must precede #view and #canvasStage");
});

test("EXAMPLE_PROJECTS and start.js WORDS use v3 names and EN/ZH metadata", () => {
  const { ctx } = loadOfferHarness({ apiImpl: async () => ({ projects: [] }) });
  const list = JSON.parse(JSON.stringify(vm.runInContext("EXAMPLE_PROJECTS", ctx)));
  assert.deepEqual(
    list.map(x => [x.kind, x.name, x.type, x.lines]),
    [
      ["app", "PulseBoard app (Demo)", "Code & workflows", 4],
      ["class", "College Math & Physics (Demo)", "Math & physics", 2],
      ["deck", "Q4 Strategy Deck (Demo)", "Excel to PPT", 1],
    ]
  );

  const startSrc = readPublic("start.js");
  assert.match(startSrc, /exApp:"Code & workflows · 4 tasks"/);
  assert.match(startSrc, /exClass:"Math & physics · 2 tasks"/);
  assert.match(startSrc, /exDeck:"Excel to PPT · 1 task"/);
  assert.match(startSrc, /exName:\{\s*app:"PulseBoard app \(Demo\)",\s*class:"College Math & Physics \(Demo\)",\s*deck:"Q4 Strategy Deck \(Demo\)"\s*\}/);
  assert.match(startSrc, /exApp:"代码与工作流 · 4 个任务"/);
  assert.match(startSrc, /exClass:"大学数学与物理 · 2 个任务"/);
  assert.match(startSrc, /exDeck:"Excel 生成 PPT · 1 个任务"/);
  assert.doesNotMatch(startSrc, /Timeline app \(Demo\)|Calculus class notes \(Demo\)|Sales review deck \(Demo\)/);
});

test("CSS invariants: .ex-offer uses --bg2, no border-left, no underline, and >= 44px phone buttons (PE-1984, PE-1653)", () => {
  const linesCss = readPublic("lines.css");
  const darkCss = readPublic("dark.css");

  const offerRule = /\.ex-offer\s*\{([^}]+)\}/.exec(linesCss);
  assert.ok(offerRule, ".ex-offer rule exists in lines.css");
  assert.match(offerRule[1], /display:\s*flex\b/);
  assert.match(offerRule[1], /background:\s*var\(--bg2\)/);
  assert.match(offerRule[1], /border-bottom:\s*1px solid var\(--line\)/);

  // Extract all .ex-offer CSS rules across lines.css & dark.css and enforce PE-1984.
  const exOfferMatches = [...linesCss.matchAll(/\.ex-offer[^\n{]*\{[^}]+\}/g), ...darkCss.matchAll(/\.ex-offer[^\n{]*\{[^}]+\}/g)];
  assert.ok(exOfferMatches.length >= 6, "Expected .ex-offer rules in lines.css and dark.css");
  for (const m of exOfferMatches) {
    assert.equal(/border-left/i.test(m[0]), false, `PE-1984: forbidden border-left in ${m[0]}`);
    assert.equal(/text-decoration\s*:\s*underline/i.test(m[0]), false, `PE-1984: forbidden underline in ${m[0]}`);
  }

  // Mobile breakpoint <= 600px hides .ex-offer-sub and sizes buttons to >= 44px.
  const mobileBlocks = [...linesCss.matchAll(/@media\s*\(max-width:\s*600px\)\s*\{([\s\S]*?)\n\}/g)].map(m => m[1]);
  const mobileBlock = mobileBlocks.find(b => b.includes(".ex-offer"));
  assert.ok(mobileBlock, "@media (max-width: 600px) block exists for .ex-offer");
  assert.match(mobileBlock, /\.ex-offer-sub[^}]*display:\s*none/);
  assert.match(mobileBlock, /\.ex-offer\s+\.btn[^}]*min-height:\s*44px/);

  // Dark mode sets --bg2 and styles .ex-offer.
  assert.match(darkCss, /--bg2:\s*#[0-9a-f]{6}/i);
  assert.match(darkCss, /:root\[data-mode="dark"\]\s+\.ex-offer\s*\{/);
});

test("i18n.js translates all upgrade banner & v3 example strings in Simplified Chinese and refreshes #examplesOffer", () => {
  const i18nSrc = readPublic("i18n.js");
  const offerEl = makeFakeElement("examplesOffer");
  offerEl.dataset.sig = "3:en";
  let offerRefreshed = 0;

  let currentLang = "zh";
  const ctx = {
    localStorage: {
      getItem: k => (k === "penecho-language" ? currentLang : null),
      setItem: (_k, v) => { currentLang = v; },
    },
    document: {
      documentElement: { lang: "en" },
      readyState: "complete",
      title: "PenEcho",
      getElementById: id => (id === "examplesOffer" ? offerEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    window: { addEventListener: () => {} },
    renderExamplesOffer: () => { offerRefreshed++; },
  };
  ctx.window.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(i18nSrc, ctx);

  const pairs = [
    ["New example projects", "新的示例项目"],
    ["3 new example projects are ready", "3 个新的示例项目已就绪"],
    [
      "Explore College Math & Physics, PulseBoard coding workflows & UI template, and an Excel-to-PPT strategy deck.",
      "体验大学数学与物理笔记、PulseBoard 编码工作流与 UI 模板，以及 Excel 生成的战略 PPT 演示文稿。",
    ],
    ["Add new examples", "添加新示例"],
    ["Not now", "暂不"],
    ["Code & workflows", "代码与工作流"],
    ["Math & physics", "大学数学与物理"],
    ["Excel to PPT", "Excel 生成 PPT"],
    ["Code & workflows · 4 tasks", "代码与工作流 · 4 个任务"],
    ["Math & physics · 2 tasks", "大学数学与物理 · 2 个任务"],
    ["Excel to PPT · 1 task", "Excel 生成 PPT · 1 个任务"],
    ["Added 3 new example projects.", "已添加 3 个新示例项目。"],
    ["Skipped. You can open any example later from an empty project.", "已跳过。你之后随时可以从空项目中打开任意示例。"],
  ];
  for (const [en, zh] of pairs) {
    assert.equal(ctx.linesT(en), zh, `Expected ZH translation for "${en}"`);
  }

  // refreshAll() clears cached #examplesOffer signature, updates aria-label, and calls renderExamplesOffer().
  ctx.linesRefreshLanguage();
  assert.equal(offerEl.dataset.sig, undefined, "refreshAll() clears #examplesOffer dataset.sig");
  assert.equal(offerEl.getAttribute("aria-label"), "新的示例项目");
  assert.equal(offerRefreshed, 1, "refreshAll() invokes renderExamplesOffer()");

  // Switching back to English resets aria-label and re-renders.
  currentLang = "en";
  offerEl.dataset.sig = "3:zh";
  ctx.linesRefreshLanguage();
  assert.equal(offerEl.getAttribute("aria-label"), "New example projects");
  assert.equal(offerRefreshed, 2);
});

test("loadProjects & renderExamplesOffer render banner on local install and stay hidden in HOSTED / EMBED modes", async () => {
  const offerPayload = {
    version: 3,
    items: [
      { kind: "app", name: "PulseBoard app (Demo)", lines: 4, meta: "Code & workflows · 4 tasks" },
      { kind: "class", name: "College Math & Physics (Demo)", lines: 2, meta: "Math & physics · 2 tasks" },
      { kind: "deck", name: "Q4 Strategy Deck (Demo)", lines: 1, meta: "Excel to PPT · 1 task" },
    ],
  };

  // Local mode with pending offer -> shows banner
  const local = loadOfferHarness({
    apiImpl: async () => ({ projects: [{ id: "p1", name: "Garden" }], examplesOffer: offerPayload }),
  });
  await local.ctx.loadProjects({ first: true });
  assert.deepEqual(local.ctx.S.examplesOffer, offerPayload);
  assert.equal(local.offerEl.hidden, false);
  assert.match(local.offerEl.innerHTML, /3 new example projects are ready/);
  assert.match(local.offerEl.innerHTML, /data-act="accept-examples-offer"/);
  assert.match(local.offerEl.innerHTML, /data-act="dismiss-examples-offer"/);

  // ZH language translates rendered banner immediately
  local.ctx.setLang("zh");
  local.ctx.renderExamplesOffer();
  assert.match(local.offerEl.innerHTML, /3 个新的示例项目已就绪/);
  assert.match(local.offerEl.innerHTML, /添加新示例/);
  assert.match(local.offerEl.innerHTML, /暂不/);

  // HOSTED mode ignores examplesOffer
  const hosted = loadOfferHarness({
    hosted: true,
    apiImpl: async () => ({ projects: [], examplesOffer: offerPayload }),
  });
  await hosted.ctx.loadProjects();
  assert.equal(hosted.ctx.S.examplesOffer, null);
  assert.equal(hosted.offerEl.hidden, true);

  // EMBED mode keeps banner hidden even when examplesOffer is present
  const embed = loadOfferHarness({
    embed: { rail: true },
    apiImpl: async () => ({ projects: [], examplesOffer: offerPayload }),
  });
  await embed.ctx.loadProjects();
  assert.equal(embed.offerEl.hidden, true);
});

test("accept-examples-offer disables buttons during POST, keeps own active project with Open toast, or switches on replaced v2 demo", async () => {
  const offerPayload = { version: 3, items: [] };
  const v3Projects = [
    { id: "p-own", name: "Garden" },
    { id: "p-app", name: "PulseBoard app (Demo)", example: "app" },
    { id: "p-class", name: "College Math & Physics (Demo)", example: "class" },
    { id: "p-deck", name: "Q4 Strategy Deck (Demo)", example: "deck" },
  ];

  // Case A: User is viewing their own project ("Garden") -> keeps Garden active and shows toast with Open action.
  {
    let releasePost;
    const postGate = new Promise(r => { releasePost = r; });
    const h = loadOfferHarness({
      apiImpl: async (url, opts) => {
        if (url === "/examples/offer" && opts.method === "POST") {
          assert.equal(opts.body?.action, "accept");
          await postGate;
          return { ok: true, action: "accept", projects: v3Projects.slice(1), examplesOffer: null };
        }
        return { projects: v3Projects };
      },
    });
    h.ctx.S.projects = [{ id: "p-own", name: "Garden" }];
    h.ctx.S.cur = "p-own";
    h.ctx.S.examplesOffer = offerPayload;
    h.ctx.renderExamplesOffer();
    assert.equal(h.offerEl.hidden, false);

    const pending = h.ctx.ACT["accept-examples-offer"]();
    const btnsDuringPost = h.offerEl.querySelectorAll("button");
    assert.equal(btnsDuringPost.length, 2);
    assert.ok(btnsDuringPost.every(b => b.disabled), "Buttons must be disabled while POST is in flight");

    releasePost();
    await pending;

    assert.equal(h.ctx.S.examplesOffer, null);
    assert.equal(h.offerEl.hidden, true);
    assert.equal(h.railRenders, 1);
    assert.deepEqual(h.switched, [], "Must stay on user's own active project");
    assert.equal(h.toasts.length, 1);
    assert.equal(h.toasts[0].msg, "Added 3 new example projects.");
    assert.equal(h.toasts[0].action?.label, "Open");
    await h.toasts[0].action.fn();
    assert.deepEqual(h.switched, ["p-app"], "Clicking Open in toast switches to PulseBoard app (Demo)");
  }

  // Case B: User was viewing a replaced legacy v2 demo ("Timeline app (Demo)") -> switches to PulseBoard app (Demo).
  {
    const h = loadOfferHarness({
      apiImpl: async (url, opts) => {
        if (url === "/examples/offer" && opts.method === "POST") {
          return { ok: true, action: "accept", projects: v3Projects.slice(1), examplesOffer: null };
        }
        return { projects: v3Projects.slice(1) };
      },
    });
    h.ctx.S.projects = [{ id: "p-v2-old", name: "Timeline app (Demo)", example: "app" }];
    h.ctx.S.cur = "p-v2-old";
    h.ctx.S.examplesOffer = offerPayload;
    h.ctx.renderExamplesOffer();

    await h.ctx.ACT["accept-examples-offer"]();
    assert.deepEqual(h.switched, ["p-app"], "Must switch to PulseBoard app (Demo) when viewing replaced v2 demo");
    assert.equal(h.offerEl.hidden, true);
    assert.equal(h.toasts[0].msg, "Added 3 new example projects.");
    assert.equal(h.toasts[0].action, null);
  }

  // Case C: User had no active project -> switches to PulseBoard app (Demo).
  {
    const h = loadOfferHarness({
      apiImpl: async (url, opts) => {
        if (url === "/examples/offer" && opts.method === "POST") {
          return { ok: true, action: "accept", projects: v3Projects.slice(1), examplesOffer: null };
        }
        return { projects: v3Projects.slice(1) };
      },
    });
    h.ctx.S.projects = [];
    h.ctx.S.cur = null;
    h.ctx.S.examplesOffer = offerPayload;
    h.ctx.renderExamplesOffer();

    await h.ctx.ACT["accept-examples-offer"]();
    assert.deepEqual(h.switched, ["p-app"], "Must switch to PulseBoard app (Demo) when no project was active");
  }
});

test("dismiss-examples-offer posts dismiss, hides #examplesOffer, and shows toast", async () => {
  const h = loadOfferHarness({
    apiImpl: async (url, opts) => {
      assert.equal(url, "/examples/offer");
      assert.equal(opts.method, "POST");
      assert.equal(opts.body?.action, "dismiss");
      return { ok: true, action: "dismiss", projects: [], examplesOffer: null };
    },
  });
  h.ctx.S.examplesOffer = { version: 3, items: [] };
  h.ctx.renderExamplesOffer();
  assert.equal(h.offerEl.hidden, false);

  await h.ctx.ACT["dismiss-examples-offer"]();
  assert.equal(h.ctx.S.examplesOffer, null);
  assert.equal(h.offerEl.hidden, true);
  assert.equal(h.toasts.length, 1);
  assert.equal(h.toasts[0].msg, "Skipped. You can open any example later from an empty project.");
});
