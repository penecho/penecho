"use strict";
require("../helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const SLIDE_TPLS = require("../../modules/design/slide-templates-catalog.js");
const F = require("../../modules/projects/format.js");
const TemplateMatch = require("../../modules/design/template-match.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const ROOT = path.resolve(__dirname, "../..");

function mkTmpDir(prefix) {
  const base = path.join(ROOT, ".tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  return fs.mkdtempSync(path.join(base, `${prefix}-`));
}

const SAMPLE_SLIDE_HTML = `<!doctype html>
<html lang="en" data-palette="board-navy">
<head>
<meta charset="utf-8">
<title>Board Deck Custom</title>
<style>
:root, html[data-palette="board-navy"] { --bg: #FFFFFF; --surface: #F4F6FA; --ink: #0F172A; --accent: #1E3A8A; }
html[data-palette="night-gold"] { --bg: #0E1117; --surface: #171C26; --ink: #F3F4F6; --accent: #D4A03C; }
.slide { width: 1280px; height: 720px; }
</style>
</head>
<body>
<section class="slide" data-slide-title="Cover · Overview"><h1>Quarterly Review</h1></section>
<section class="slide"><h2>Revenue Trajectory</h2></section>
<section class="slide" data-slide-title="Roadmap · Next 2Q"><h2>Roadmap</h2></section>
</body>
</html>`;

const TINY_PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("createSlideTemplates persists custom slide decks, detects palettes and slides, prevents defects, and syncs slide-templates.md", () => {
  const dir = mkTmpDir("slide-tpl-store");
  try {
    const store = SLIDE_TPLS.createSlideTemplates({ directory:dir });
    assert.equal(store.customList().length, 0);

    const created = store.create({
      label:"Board Deck",
      usage:"Board Meetings · Quarterly Reviews",
      summary:"High-contrast executive deck with 3 clean sections.",
      html:SAMPLE_SLIDE_HTML,
      thumbDataUrl:TINY_PNG_DATA_URL,
    });
    assert.equal(created.id, "board-deck");
    assert.equal(created.custom, true);
    assert.equal(created.hasThumb, true);
    assert.deepEqual(created.palettes.map(p => p.id), ["board-navy", "night-gold"]);
    assert.deepEqual(created.slides, ["Cover · Overview", "Revenue Trajectory", "Roadmap · Next 2Q"]);
    assert.equal(created.slideCount, 3);

    const refPath = store.templateFile("board-deck");
    assert.ok(refPath && fs.existsSync(refPath));

    // Prevent Defect 1 (disk collision even for oversized unindexed file)
    const giantPath = path.join(store.directory, "huge-deck.html");
    fs.writeFileSync(giantPath, "<!-- keep-slide -->" + "a".repeat(2 * 1024 * 1024 + 32), "utf8");
    assert.throws(() => store.create({ id:"huge-deck", label:"Huge Deck", html:SAMPLE_SLIDE_HTML }), err => err.code === "ID_TAKEN" && err.status === 409);
    assert.equal(fs.readFileSync(giantPath, "utf8").startsWith("<!-- keep-slide -->"), true);

    // Prevent Defect 2 (atomic update validation before disk write or state mutation)
    assert.throws(
      () => store.update("board-deck", { label:"Broken Update", html:"<html><body>BAD</body></html>", thumbDataUrl:"data:text/plain;base64,SGk=" }),
      err => err.code === "BAD_THUMB" && err.status === 400,
    );
    assert.equal(store.get("board-deck").label, "Board Deck");
    assert.equal(store.readHtml("board-deck"), SAMPLE_SLIDE_HTML);

    // Prevent Defect 3 (reserve AI picks / auto labels on create & update)
    assert.throws(() => store.create({ label:"AI picks", html:SAMPLE_SLIDE_HTML }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.create({ id:"safe-id", label:"AUTO", html:SAMPLE_SLIDE_HTML }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.update("board-deck", { label:"ai picks" }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.create({ id:"swiss-editorial", label:"Dup Builtin", html:SAMPLE_SLIDE_HTML }), err => err.code === "ID_TAKEN" && err.status === 409);

    // Auto-discover dropped .html file & sync slide-templates.md
    const droppedPath = path.join(store.directory, "team-sync.html");
    fs.writeFileSync(droppedPath, "<!doctype html><html><head><title>Team Sync</title></head><body><div class='slide'><h1>Weekly Sync</h1></div></body></html>", "utf8");
    const reloaded = SLIDE_TPLS.createSlideTemplates({ directory:dir });
    assert.equal(reloaded.get("team-sync")?.label, "Team Sync");
    assert.deepEqual(reloaded.get("team-sync")?.slides, ["Weekly Sync"]);

    const rulesDir = path.join(dir, "rules");
    reloaded.installRules(rulesDir);
    const md = fs.readFileSync(path.join(rulesDir, SLIDE_TPLS.RULES_NAME), "utf8");
    assert.match(md, /## Custom Slide Templates \(Your Instance\)/);
    assert.match(md, /### Board Deck \(`board-deck`\)/);
    assert.ok(md.includes(refPath), "slide-templates.md includes custom slide Reference HTML path");
    assert.equal(fs.existsSync(path.join(rulesDir, SLIDE_TPLS.CARDS_DIR_NAME, "swiss-editorial.md")), true, "built-in cards still installed");

    // injectSlidePreviewBridge injects bridge once and leaves built-in bridges untouched
    const bridged = SLIDE_TPLS.injectSlidePreviewBridge(SAMPLE_SLIDE_HTML);
    assert.match(bridged, /penecho-slide-go/);
    assert.match(bridged, /penecho-slide-palette/);
    assert.equal(SLIDE_TPLS.injectSlidePreviewBridge(bridged), bridged, "bridge injection is idempotent");

    // Built-in templates cannot be updated/removed
    assert.throws(() => reloaded.update("swiss-editorial", { label:"X" }), err => err.status === 403);
    assert.throws(() => reloaded.remove("swiss-editorial"), err => err.status === 403);
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test("format.js and template-match.js resolve custom slide templates with stable IDs surviving rename", () => {
  const dir = mkTmpDir("slide-tpl-format");
  try {
    const store = SLIDE_TPLS.createSlideTemplates({ directory:dir });
    store.create({
      label:"Aurora Board",
      usage:"Quarterly Board · Finance KPI",
      summary:"Executive boardroom deck for finance KPI synthesis.",
      html:SAMPLE_SLIDE_HTML,
    });

    const line = F.makeLine({ kind:"slides", sub:"aurora-board", color:"night-gold" }, { slideTemplates:store });
    assert.equal(line, "> Make · Slides · Aurora Board · Night Gold <!-- id:aurora-board -->");

    // Built-in slide line stays unchanged with no id comment
    const biLine = F.makeLine({ kind:"slides", sub:"swiss-editorial", color:"zurich-vermilion" }, { slideTemplates:store });
    assert.equal(biLine, "> Make · Slides · Swiss Editorial · Zurich Vermilion");

    // Renaming custom slide template keeps existing Tasks pinned to original id
    store.update("aurora-board", { label:"Aurora Board v2" });
    store.create({ id:"aurora-other", label:"Aurora Board", html:SAMPLE_SLIDE_HTML });
    const parsedAfterRename = F.makeOfBody(line, { slideTemplates:store });
    assert.equal(parsedAfterRename.sub, "aurora-board");
    assert.equal(parsedAfterRename.subLabel, "Aurora Board v2");
    assert.equal(parsedAfterRename.color, "night-gold");

    const say = F.makeSay(
      parsedAfterRename,
      path.join(dir, "files", "deck"),
      path.join(dir, ".penecho", "ppt-slides.md"),
      "",
      "",
      "",
      { slideTemplates:store },
    );
    assert.match(say, /custom "Aurora Board v2" template/);
    assert.match(say, /ppt-slides\.md/);
    assert.ok(say.includes(store.templateFile("aurora-board")), "makeSay hands agent exact custom slide reference HTML path");

    // Auto-matching suggests custom slide template and emits ref: path instead of nonexistent card:
    const picks = TemplateMatch.suggestTemplates("slides", "Build an Aurora Board v2 finance KPI deck", { slideTemplates:store });
    assert.equal(picks[0]?.id, "aurora-board");
    const hint = TemplateMatch.templateHintSentence("slides", "Build an Aurora Board v2 finance KPI deck", { slideDir:path.join(dir, ".penecho"), slideTemplates:store });
    assert.ok(hint.includes(store.templateFile("aurora-board")));
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

async function startHttpServer(lines) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const handled = await lines.handle(req, res, url);
    if (!handled && !res.headersSent) {
      res.writeHead(404, { "Content-Type":"application/json" });
      res.end(JSON.stringify({ error:"Not found" }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, baseUrl:`http://127.0.0.1:${port}` };
}

test("HTTP /api/lines/slide-templates supports CRUD, sandboxed preview CSP, thumbnails, rule sync, and Cloud-only guard", async () => {
  const dir = mkTmpDir("slide-tpl-http");
  const docs = path.join(dir, "demo-docs");
  fs.mkdirSync(docs, { recursive:true });
  const readJson = (req, limit = 5 * 1024 * 1024) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", c => { size += c.length; if (size > limit) { reject(Object.assign(new Error("Too large"), { status:413 })); req.destroy(); return; } chunks.push(c); });
    req.on("end", () => { const raw = Buffer.concat(chunks).toString("utf8").trim(); resolve(raw ? JSON.parse(raw) : {}); });
    req.on("error", reject);
  });
  const send = (res, status, data, type = "application/json; charset=utf-8") => {
    res.writeHead(status, { "Content-Type":type });
    res.end(typeof data === "string" ? data : JSON.stringify(data));
  };

  const lines = createProjectLines({
    directory:path.join(dir, "state"),
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson,
    send,
    agents:{ available:() => [], check:() => ({ agents:[], problems:0 }), names:() => ({}) },
    computerRounds:0,
  });
  const proj = lines.service.store.create({ name:"Demo", docsPath:docs });
  const { server, baseUrl } = await startHttpServer(lines);
  try {
    const list0 = await fetch(`${baseUrl}/api/lines/slide-templates`).then(r => r.json());
    assert.equal(list0.canRun, true);
    assert.deepEqual(list0.templates, []);

    const createRes = await fetch(`${baseUrl}/api/lines/slide-templates`, {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ label:"Deck Studio", usage:"Product Reviews", html:SAMPLE_SLIDE_HTML, thumbDataUrl:TINY_PNG_DATA_URL }),
    });
    assert.equal(createRes.status, 200);
    const created = await createRes.json();
    assert.equal(created.template.id, "deck-studio");
    assert.equal(created.template.slideCount, 3);

    const rulesMd = fs.readFileSync(path.join(proj.docsPath, ".penecho", "slide-templates.md"), "utf8");
    assert.match(rulesMd, /### Deck Studio \(`deck-studio`\)/);

    const prevRes = await fetch(`${baseUrl}/api/lines/slide-templates/deck-studio/preview?embed=1&slide=2&palette=night-gold`);
    assert.equal(prevRes.status, 200);
    const csp = prevRes.headers.get("content-security-policy") || "";
    assert.match(csp, /sandbox allow-scripts/);
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /frame-ancestors 'self'/);
    const prevHtml = await prevRes.text();
    assert.match(prevHtml, /penecho-slide-go/);

    const thumbRes = await fetch(`${baseUrl}/api/lines/slide-templates/deck-studio/thumb`);
    assert.equal(thumbRes.status, 200);
    assert.equal(thumbRes.headers.get("content-type"), "image/png");

    const detail = await fetch(`${baseUrl}/api/lines/slide-templates/deck-studio`).then(r => r.json());
    assert.equal(detail.template.html, SAMPLE_SLIDE_HTML);

    const patchRes = await fetch(`${baseUrl}/api/lines/slide-templates/deck-studio`, {
      method:"PATCH",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ label:"Deck Studio v2" }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).template.label, "Deck Studio v2");

    const delRes = await fetch(`${baseUrl}/api/lines/slide-templates/deck-studio`, { method:"DELETE" });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).templates.length, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
    lines.close?.();
    fs.rmSync(dir, { recursive:true, force:true });
  }

  // Cloud-only mode disables custom slide templates
  const cloudDir = mkTmpDir("slide-tpl-cloud");
  const cloudLines = createProjectLines({
    directory:path.join(cloudDir, "state"),
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson,
    send,
    agents:{ available:() => [], check:() => ({ agents:[], problems:0 }), names:() => ({}) },
    serviceOptions:{ cloudOnly:true },
    computerRounds:0,
  });
  const cloudSrv = await startHttpServer(cloudLines);
  try {
    const list = await fetch(`${cloudSrv.baseUrl}/api/lines/slide-templates`).then(r => r.json());
    assert.equal(list.canRun, false);
    const post = await fetch(`${cloudSrv.baseUrl}/api/lines/slide-templates`, {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ label:"Blocked", html:SAMPLE_SLIDE_HTML }),
    });
    assert.equal(post.status, 409);
  } finally {
    await new Promise(resolve => cloudSrv.server.close(resolve));
    cloudLines.close?.();
    fs.rmSync(cloudDir, { recursive:true, force:true });
  }
});

test("Helpers UI Designs and Slides pages render master-detail management, Customize copy, Use in new task, unsaved guard, and Hosted rules", async () => {
  const makeCode = require("../helpers/source.js").source("apps/web/lines/make.js");
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><div id="lightbox" hidden></div></body></html>');
  const boxes = {}, navigations = [], quickStarts = [], confirms = [], apiCalls = [];
  let customUi = [{ id:"my-ui", label:"My UI", usage:"Internal", summary:"Clean", defaultVp:"desktop", palettes:[{ id:"slate", label:"Slate", swatches:["#F8FAFC", "#FFFFFF", "#0F172A", "#2563EB"] }], custom:true, hasThumb:false, updatedAt:10 }];
  let customSlides = [{ id:"my-deck", label:"My Deck", usage:"Board", summary:"Sharp", slides:["Cover", "Metrics", "Plan"], slideCount:3, palettes:[{ id:"board-navy", label:"Board Navy", swatches:["#FFFFFF", "#F4F6FA", "#0F172A", "#1E3A8A"] }], custom:true, hasThumb:false, updatedAt:20 }];
  const ACT = {};
  const S = { route:{ view:"ui-designs", template:"quiet-product" }, comp:boxes, quickStart:false, newPage:false, shelfPage:"" };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    encodeURIComponent, setTimeout, clearTimeout, addEventListener:() => {},
    ACT, ICONS:{}, S, HOSTED:false, EMBED:false, QS_KEY:"quick-start",
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(n = "") => `<svg data-ic="${n}"></svg>`,
    comp:k => (boxes[k] ||= { text:"", files:[], refers:[], flags:{} }),
    rememberBoxes:() => {}, syncComposer:() => {}, closeMenu:() => {},
    closeLightbox:() => { const lb = document.getElementById("lightbox"); lb.hidden = true; lb.innerHTML = ""; },
    openQuickStart:() => { quickStarts.push(true); },
    go:r => { navigations.push(r); S.route = r; },
    syncHash:() => {},
    render:() => {
      const v = document.getElementById("view");
      if (S.route.view === "ui-designs") v.innerHTML = ctx.uiDesignsPageHTML({}, S.route);
      else if (S.route.view === "slides") v.innerHTML = ctx.slidesPageHTML({}, S.route);
    },
    toast:() => {},
    challengerConfirm:opts => { confirms.push(opts); },
    fetch:async () => ({ ok:true, text:async () => "<!doctype html><html><body><h1>Copied Built-in</h1></body></html>" }),
    api:async (url, opts = {}) => {
      apiCalls.push({ url, method:opts.method || "GET", body:opts.body });
      if (url === "/ui-templates" && (!opts.method || opts.method === "GET")) return { templates:customUi, canRun:true };
      if (url === "/slide-templates" && (!opts.method || opts.method === "GET")) return { templates:customSlides, canRun:true };
      if (url === "/ui-templates/my-ui" && (!opts.method || opts.method === "GET")) return { template:{ ...customUi[0], html:"<!doctype html><html><body>My UI HTML</body></html>" }, canRun:true };
      if (url === "/slide-templates/my-deck" && (!opts.method || opts.method === "GET")) return { template:{ ...customSlides[0], html:SAMPLE_SLIDE_HTML }, canRun:true };
      if (url === "/ui-templates" && opts.method === "POST") {
        const created = { id:"quiet-product-copy", label:opts.body.label, usage:opts.body.usage, summary:opts.body.summary, defaultVp:opts.body.defaultVp || "desktop", palettes:[], custom:true, hasThumb:false, updatedAt:30 };
        customUi = [...customUi, created];
        return { template:created, templates:customUi, canRun:true };
      }
      return { templates:[], canRun:true };
    },
    apiUrl:p => `/api/lines${p}`,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(makeCode, ctx);

  // 0. Deep link to a custom template preserves S.route.template while custom templates are still loading
  S.route = { view:"ui-designs", template:"my-ui" };
  ctx.render();
  assert.equal(S.route.template, "my-ui", "initial render before custom templates load must not clobber custom deep link");
  assert.match(document.getElementById("view").innerHTML, /sch-loading/);
  ctx.takeCustomUiTemplates({ templates:customUi, canRun:true });
  assert.equal(S.route.template, "my-ui");
  assert.match(document.getElementById("view").innerHTML, /My UI/);
  ctx.takeCustomSlideTemplates({ templates:customSlides, canRun:true });
  S.route = { view:"ui-designs", template:"quiet-product" };

  // 1. UI Designs Helpers page (built-in selected)
  ctx.render();
  const uiHtml = document.getElementById("view").innerHTML;
  assert.match(uiHtml, /class="sch-wrap chl-wrap tpl-wrap is-ui"/);
  assert.match(uiHtml, /Your templates/);
  assert.match(uiHtml, /Built-in templates/);
  assert.match(uiHtml, /data-act="tpl-use-task"/);
  assert.match(uiHtml, /data-act="tpl-customize"/);
  assert.match(uiHtml, /data-act="tpl-fullscreen"/);
  assert.match(uiHtml, /data-act="tpl-vp" data-vp="desktop"/);
  assert.match(uiHtml, /sandbox="allow-scripts"/);

  // Use in new task opens Quick Start with template + palette pre-selected
  ACT["tpl-use-task"]({ dataset:{ kind:"ui", id:"quiet-product" } });
  assert.equal(quickStarts.length, 1);
  assert.equal(boxes["quick-start"].flags.make.kind, "ui");
  assert.equal(boxes["quick-start"].flags.make.sub, "quiet-product");

  // Customize copy fetches built-in HTML and loads into new custom draft
  await ACT["tpl-customize"]({ dataset:{ kind:"ui", id:"quiet-product" } });
  assert.equal(S.route.template, "new");
  assert.match(document.getElementById("view").innerHTML, /Quiet Product Copy/);
  assert.match(document.getElementById("view").innerHTML, /Copied Built-in/);

  // Unsaved-changes guard fires challengerConfirm when switching template while dirty
  ACT["tpl-select"]({ dataset:{ kind:"ui", id:"my-ui" } });
  assert.equal(confirms.length, 1);
  assert.equal(confirms[0].title, "Leave without saving?");
  await confirms[0].run();
  assert.equal(S.route.template, "my-ui");

  // Custom UI template renders Preview / Edit tabs + Ask AI + Delete
  const customUiHtml = document.getElementById("view").innerHTML;
  assert.match(customUiHtml, /data-act="tpl-mode" data-kind="ui" data-mode="preview"/);
  assert.match(customUiHtml, /data-act="tpl-mode" data-kind="ui" data-mode="edit"/);
  assert.match(customUiHtml, /data-act="tpl-ask"/);
  assert.match(customUiHtml, /data-act="tpl-delete"/);

  // 2. Slides Helpers page renders 3-slide custom deck switcher and built-in 5-slide switcher
  S.route = { view:"slides", template:"my-deck" };
  ctx.render();
  const slideHtml = document.getElementById("view").innerHTML;
  assert.match(slideHtml, /class="sch-wrap chl-wrap tpl-wrap is-slides"/);
  assert.match(slideHtml, /1 \/ 3/, "custom 3-slide deck shows 1 / 3 page count");
  assert.match(slideHtml, /data-act="tpl-slide-go" data-slide="3"/);

  // 3. Hosted mode hides Slides and disables Customize copy on UI Designs
  ctx.HOSTED = true;
  S.route = { view:"ui-designs", template:"quiet-product" };
  ctx.render();
  const hostedUiHtml = document.getElementById("view").innerHTML;
  assert.doesNotMatch(hostedUiHtml, /data-act="tpl-customize"/);
  S.route = { view:"slides" };
  ctx.render();
  assert.match(document.getElementById("view").innerHTML, /Slides work in PenEcho on a computer\./);
});

test("routing, projbar, mobile drawer, and Chinese i18n wire UI Designs and Slides cleanly", () => {
  const mainJs = require("../helpers/source.js").source("apps/web/lines/main.js");
  const pagesJs = require("../helpers/source.js").source("apps/web/lines/pages.js");
  const navJs = require("../helpers/source.js").source("apps/web/lines/navigation.js");
  const i18nJs = require("../helpers/source.js").source("apps/web/lines/i18n.js");

  assert.match(mainJs, /'ui-designs':/);
  assert.match(mainJs, /slides:/);
  assert.match(mainJs, /UI Designs · PenEcho/);
  assert.match(mainJs, /Slides · PenEcho/);
  assert.match(mainJs, /loadCustomSlideTemplates/);
  assert.match(pagesJs, /data-act="new-ui-template"/);
  assert.match(pagesJs, /data-act="new-slide-template"/);
  assert.match(navJs, /'open-ui-designs', 'open-slides'/);

  for (const key of [
    "UI Designs",
    "Manage in Helpers",
    "Your templates",
    "Built-in templates",
    "Use in new task",
    "Customize copy",
    "Detected slides",
    "New slide template",
    "New UI template",
    "Could not load template.",
  ]) {
    assert.ok(i18nJs.includes(`'${key}': '`), `i18n.js includes Chinese translation for "${key}"`);
  }
  assert.ok(i18nJs.includes("'Could not load template.': '无法加载模板。'"), 'i18n.js maps "Could not load template." to "无法加载模板。"');
});

function createMakeHelperHarness({ customUi = [], customSlides = [], apiHandler, fetchHandler, initialRoute = { view:"ui-designs", template:"quiet-product" } } = {}) {
  const makeCode = require("../helpers/source.js").source("apps/web/lines/make.js");
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><div id="lightbox" hidden></div></body></html>');
  const boxes = {}, navigations = [], quickStarts = [], confirms = [], apiCalls = [], toasts = [];
  let renderCount = 0;
  const ACT = {};
  const S = { route:{ ...initialRoute }, comp:boxes, quickStart:false, newPage:false, shelfPage:"" };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    encodeURIComponent, setTimeout, clearTimeout, addEventListener:() => {},
    ACT, ICONS:{}, S, HOSTED:false, EMBED:false, QS_KEY:"quick-start",
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(n = "") => `<svg data-ic="${n}"></svg>`,
    comp:k => (boxes[k] ||= { text:"", files:[], refers:[], flags:{} }),
    rememberBoxes:() => {}, syncComposer:() => {}, closeMenu:() => {},
    closeLightbox:() => { const lb = document.getElementById("lightbox"); lb.hidden = true; lb.innerHTML = ""; lb.dispatchEvent(new window.Event("penecho-lightbox-closed")); },
    openQuickStart:() => { quickStarts.push(true); },
    go:r => { navigations.push(r); S.route = r; },
    syncHash:() => {},
    render:() => {
      renderCount++;
      const v = document.getElementById("view");
      if (S.route.view === "ui-designs") v.innerHTML = ctx.uiDesignsPageHTML({}, S.route);
      else if (S.route.view === "slides") v.innerHTML = ctx.slidesPageHTML({}, S.route);
    },
    toast:m => { toasts.push(m); },
    challengerConfirm:opts => { confirms.push(opts); },
    fetch:fetchHandler || (async () => ({ ok:true, text:async () => "<!doctype html><html><body><h1>Copied Built-in</h1></body></html>" })),
    api:async (url, opts = {}) => {
      apiCalls.push({ url, method:opts.method || "GET", body:opts.body });
      if (apiHandler) return apiHandler(url, opts);
      if (url === "/ui-templates" && (!opts.method || opts.method === "GET")) return { templates:customUi, canRun:true };
      if (url === "/slide-templates" && (!opts.method || opts.method === "GET")) return { templates:customSlides, canRun:true };
      return { templates:[], canRun:true };
    },
    apiUrl:p => `/api/lines${p}`,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(makeCode, ctx);
  ctx.takeCustomUiTemplates({ templates:customUi, canRun:true });
  ctx.takeCustomSlideTemplates({ templates:customSlides, canRun:true });
  return {
    window, document, ctx, ACT, S, apiCalls, toasts, confirms,
    get renderCount() { return renderCount; },
    resetRenderCount() { renderCount = 0; },
  };
}

test("Helpers search and filter repaint only .sch-list without replacing .tpl-frame and respect IME composition", () => {
  const customUi = [
    { id:"my-ui", label:"My Brand UI", usage:"Internal Ops", summary:"Clean", defaultVp:"desktop", palettes:[], custom:true, hasThumb:false, updatedAt:10 },
  ];
  const h = createMakeHelperHarness({ customUi, initialRoute:{ view:"ui-designs", template:"quiet-product" } });
  const { window, document, ctx, ACT } = h;

  ctx.render();
  h.resetRenderCount();

  const searchEl = document.getElementById("tplSearch-ui");
  const detailEl = document.getElementById("tplDetail-ui");
  const frameEl = detailEl.querySelector(".tpl-frame");
  const listEl = document.querySelector(".tpl-wrap.is-ui .sch-list");
  assert.ok(searchEl && detailEl && frameEl && listEl);
  listEl.scrollTop = 140;

  // IME composing input must be ignored until compositionend
  searchEl.value = "my bran";
  const composingEv = new window.Event("input", { bubbles:true });
  Object.defineProperty(composingEv, "isComposing", { value:true });
  searchEl.dispatchEvent(composingEv);
  assert.equal(h.renderCount, 0, "composing input must not trigger full render()");
  assert.equal(vm.runInContext("TPL_HELPER.ui.query", ctx), "", "composing input must not mutate query");
  assert.ok(listEl.querySelector('[data-id="quiet-product"]'), "list unchanged during IME composition");

  // compositionend commits the query and repaints only .sch-list
  searchEl.value = "My Brand";
  searchEl.dispatchEvent(new window.Event("compositionend", { bubbles:true }));
  assert.equal(h.renderCount, 0, "compositionend must not call full render()");
  assert.equal(vm.runInContext("TPL_HELPER.ui.query", ctx), "My Brand");
  assert.equal(document.getElementById("tplSearch-ui"), searchEl, "#tplSearch-ui node is preserved");
  assert.equal(document.getElementById("tplDetail-ui"), detailEl, "#tplDetail-ui node is preserved");
  assert.equal(document.querySelector(".tpl-frame"), frameEl, ".tpl-frame node is not replaced");
  assert.equal(listEl.scrollTop, 140, ".sch-list scrollTop is preserved");
  assert.ok(listEl.querySelector('[data-id="my-ui"]'), "matching custom template stays in filtered list");
  assert.equal(listEl.querySelector('[data-id="quiet-product"]'), null, "non-matching built-in template filtered out");

  // Regular (non-composing) input updates list in place without full render()
  searchEl.value = "";
  searchEl.dispatchEvent(new window.Event("input", { bubbles:true }));
  assert.equal(h.renderCount, 0, "search input must not call full render()");
  assert.equal(document.querySelector(".tpl-frame"), frameEl, ".tpl-frame node is preserved on search input");
  const rowBeforeBlur = listEl.querySelector('[data-id="quiet-product"]');
  assert.ok(rowBeforeBlur, "clearing search restores built-in templates");

  // Blurring search fires `change` with the same value — must NOT replace .sch-list nodes (which would swallow a row click between mousedown and mouseup)
  searchEl.dispatchEvent(new window.Event("change", { bubbles:true }));
  assert.equal(listEl.querySelector('[data-id="quiet-product"]'), rowBeforeBlur, "change event with unchanged query must preserve list row DOM nodes");

  // Clicking tpl-filter updates .sch-list and .chl-kind-pill states in place without full render()
  ACT["tpl-filter"]({ dataset:{ kind:"ui", filter:"yours" } });
  assert.equal(h.renderCount, 0, "tpl-filter must not call full render()");
  assert.equal(document.querySelector(".tpl-frame"), frameEl, ".tpl-frame node is preserved on filter click");
  assert.equal(listEl.scrollTop, 140, ".sch-list scrollTop is preserved on filter click");
  assert.ok(listEl.querySelector('[data-id="my-ui"]'), "yours filter shows custom template");
  assert.equal(listEl.querySelector('[data-id="quiet-product"]'), null, "yours filter hides built-in templates");
  const yoursPill = document.querySelector('.tpl-wrap.is-ui .chl-kind-pill[data-filter="yours"]');
  const allPill = document.querySelector('.tpl-wrap.is-ui .chl-kind-pill[data-filter="all"]');
  assert.equal(yoursPill.classList.contains("on"), true);
  assert.equal(yoursPill.getAttribute("aria-pressed"), "true");
  assert.equal(allPill.classList.contains("on"), false);
  assert.equal(allPill.getAttribute("aria-pressed"), "false");

  // Fallback to full templatesHelperRepaint when page DOM is not mounted
  document.getElementById("view").innerHTML = "";
  ctx.templatesHelperRepaintList("ui");
  assert.equal(h.renderCount, 1, "falls back to templatesHelperRepaint when .tpl-wrap is not mounted");
});

test("Helpers edit-mode detail load preserves in-flight metadata edits and recovers cleanly from fetch failure", async () => {
  const customUi = [
    { id:"my-ui", label:"My UI", usage:"Internal", summary:"Clean", defaultVp:"desktop", palettes:[], custom:true, hasThumb:true, updatedAt:10 },
  ];
  let deferred = null;
  let mode = "defer";
  const h = createMakeHelperHarness({
    customUi,
    initialRoute:{ view:"ui-designs", template:"my-ui" },
    apiHandler:async (url, opts = {}) => {
      if (url === "/ui-templates/my-ui" && (!opts.method || opts.method === "GET")) {
        if (mode === "defer") {
          return new Promise((resolve, reject) => { deferred = { resolve, reject }; });
        }
        if (mode === "fail") {
          throw new Error("Network offline");
        }
        return {
          template:{
            ...customUi[0],
            summary:"Server Summary",
            html:"<!doctype html><html><body>Loaded HTML</body></html>",
            updatedAt:12,
          },
          canRun:true,
        };
      }
      return { templates:customUi, canRun:true };
    },
  });
  const { window, document, ctx, ACT, apiCalls } = h;

  // Part A: Metadata edits while GET /:id is in flight are preserved when detail resolves
  ctx.render();
  ACT["tpl-mode"]({ dataset:{ kind:"ui", mode:"edit" } });
  assert.ok(deferred, "GET /ui-templates/my-ui started in flight");
  assert.equal(document.getElementById("tplHtml").disabled, true, "#tplHtml disabled while loading");
  assert.equal(document.getElementById("tplSave").disabled, true, "#tplSave disabled while loading");

  // User edits label, usage, defaultVp, and removeThumb while GET is in flight (leaves summary untouched)
  const labelInput = document.getElementById("tplLabel");
  labelInput.value = "My UI Edited";
  labelInput.dispatchEvent(new window.Event("input", { bubbles:true }));
  const usageInput = document.getElementById("tplUsage");
  usageInput.value = "Edited Usage";
  usageInput.dispatchEvent(new window.Event("input", { bubbles:true }));
  ACT["tpl-def-vp"]({ dataset:{ kind:"ui", vp:"phone" } });
  ACT["tpl-clear-thumb"]({ dataset:{ kind:"ui" } });

  // Resolve GET /:id
  deferred.resolve({
    template:{
      ...customUi[0],
      label:"My UI",
      usage:"Internal",
      summary:"Server Updated Summary",
      defaultVp:"desktop",
      hasThumb:true,
      html:"<!doctype html><html><body>Fresh HTML</body></html>",
      updatedAt:11,
    },
    canRun:true,
  });
  await new Promise(r => setTimeout(r, 10));

  const draftAfterLoad = vm.runInContext("TPL_HELPER.ui.draft", ctx);
  assert.equal(draftAfterLoad.loading, false);
  assert.equal(draftAfterLoad.label, "My UI Edited", "in-flight label edit preserved");
  assert.equal(draftAfterLoad.usage, "Edited Usage", "in-flight usage edit preserved");
  assert.equal(draftAfterLoad.summary, "Server Updated Summary", "unedited summary updated from server");
  assert.equal(draftAfterLoad.defaultVp, "phone", "in-flight defaultVp edit preserved");
  assert.equal(draftAfterLoad.removeThumb, true, "in-flight removeThumb edit preserved");
  assert.equal(draftAfterLoad.html, "<!doctype html><html><body>Fresh HTML</body></html>", "fetched HTML merged");
  assert.equal(draftAfterLoad.base.html, "<!doctype html><html><body>Fresh HTML</body></html>", "draft.base updated with fetched HTML");
  assert.equal(draftAfterLoad.base.label, "My UI", "draft.base updated with server label");
  assert.equal(document.getElementById("tplSave").disabled, false, "#tplSave enabled because preserved edits are dirty");

  // Part B: Failed GET /:id sets loadError, disables #tplHtml & #tplSave, renders tpl-draft-retry, and recovers on retry
  mode = "fail";
  vm.runInContext("TPL_HELPER.ui.draft = null; TPL_HELPER.ui.mode = 'preview';", ctx);
  ACT["tpl-mode"]({ dataset:{ kind:"ui", mode:"edit" } });
  await new Promise(r => setTimeout(r, 10));

  const failedDraft = vm.runInContext("TPL_HELPER.ui.draft", ctx);
  assert.equal(failedDraft.loadError, "Network offline");
  assert.equal(failedDraft.error, "Network offline");
  assert.equal(document.getElementById("tplHtml").disabled, true, "#tplHtml stays disabled on loadError");
  assert.equal(document.getElementById("tplSave").disabled, true, "#tplSave stays disabled on loadError");
  const retryBtn = document.querySelector('[data-act="tpl-draft-retry"][data-kind="ui"][data-id="my-ui"]');
  assert.ok(retryBtn, "renders Try again button with data-act=tpl-draft-retry");

  // Editing label/summary/thumbDataUrl during loadError must NOT re-enable #tplSave or hide #tplError, and submit must not PATCH
  const failLabel = document.getElementById("tplLabel");
  failLabel.value = "Attempted Edit During Error";
  failLabel.dispatchEvent(new window.Event("input", { bubbles:true }));
  const failSummary = document.getElementById("tplSummary");
  failSummary.value = "Edited Summary During Error";
  failSummary.dispatchEvent(new window.Event("input", { bubbles:true }));
  vm.runInContext(`TPL_HELPER.ui.draft.thumbDataUrl = ${JSON.stringify(TINY_PNG_DATA_URL)};`, ctx);
  assert.equal(document.getElementById("tplSave").disabled, true, "#tplSave remains disabled during loadError even after editing metadata");
  assert.equal(document.getElementById("tplError").hidden, false, "#tplError remains visible during loadError");
  const patchCallsBefore = apiCalls.filter(c => c.method === "PATCH").length;
  await ctx.saveTemplateHelperForm(document.getElementById("tplForm"));
  assert.equal(apiCalls.filter(c => c.method === "PATCH").length, patchCallsBefore, "saveTemplateHelperForm refuses to PATCH while loadError is set");

  // Retry succeeds, clears loadError, loads HTML, preserves metadata edits, and enables #tplHtml & #tplSave
  mode = "ok";
  await ACT["tpl-draft-retry"](retryBtn);
  const recoveredDraft = vm.runInContext("TPL_HELPER.ui.draft", ctx);
  assert.equal(recoveredDraft.loadError, "");
  assert.equal(recoveredDraft.error, "");
  assert.equal(recoveredDraft.loading, false);
  assert.equal(recoveredDraft.html, "<!doctype html><html><body>Loaded HTML</body></html>");
  assert.equal(recoveredDraft.label, "Attempted Edit During Error", "label edit survives failed load + retry");
  assert.equal(recoveredDraft.summary, "Edited Summary During Error", "summary edit survives failed load + retry");
  assert.equal(recoveredDraft.thumbDataUrl, TINY_PNG_DATA_URL, "thumbDataUrl edit survives failed load + retry");
  assert.equal(document.getElementById("tplHtml").disabled, false, "#tplHtml re-enabled after retry");
  assert.equal(document.getElementById("tplSave").disabled, false, "#tplSave enabled after retry");
  assert.equal(document.querySelector('[data-act="tpl-draft-retry"]'), null, "retry button removed after recovery");

  // Part C: Modal editor mirrors loadError protection + ui-tpl-draft-retry recovery
  mode = "fail";
  await ctx.openUiTemplateEditor({ id:"my-ui" });
  const lb = document.getElementById("lightbox");
  const modalSubmit = lb.querySelector('.uit-editor-form button[type="submit"]');
  const modalHtml = lb.querySelector('.uit-editor-form [name="html"]');
  const modalRetry = lb.querySelector('[data-act="ui-tpl-draft-retry"]');
  assert.equal(vm.runInContext("CUSTOM_UI_TPLS.editor.loadError", ctx), "Network offline");
  assert.equal(modalHtml.disabled, true, "modal HTML input disabled on loadError");
  assert.equal(modalSubmit.disabled, true, "modal Save button disabled on loadError");
  assert.ok(modalRetry, "modal renders ui-tpl-draft-retry button");

  const modalPatchBefore = apiCalls.filter(c => c.method === "PATCH").length;
  await ctx.submitUiTemplateForm(lb.querySelector(".uit-editor-form"));
  assert.equal(apiCalls.filter(c => c.method === "PATCH").length, modalPatchBefore, "submitUiTemplateForm refuses to PATCH while loadError is set");

  mode = "ok";
  await ACT["ui-tpl-draft-retry"](modalRetry);
  assert.equal(vm.runInContext("CUSTOM_UI_TPLS.editor.loadError", ctx), "");
  assert.equal(lb.querySelector('.uit-editor-form [name="html"]').disabled, false, "modal HTML enabled after retry");
  assert.equal(lb.querySelector('.uit-editor-form [name="html"]').value, "<!doctype html><html><body>Loaded HTML</body></html>");
  assert.equal(lb.querySelector('.uit-editor-form button[type="submit"]').disabled, false, "modal Save enabled after retry");
  assert.equal(lb.querySelector('[data-act="ui-tpl-draft-retry"]'), null, "modal retry button removed after recovery");
});

test("tpl-customize disambiguates Copy / Copy 2 / Copy 3 (max 60 chars) and #tplLabel live-syncs new template heading", async () => {
  const longName = "Very Long Custom Template Name For Truncation Check Alpha";
  const customUi = [
    { id:"qp-copy", label:"quiet product copy", usage:"", summary:"", defaultVp:"desktop", palettes:[], custom:true, hasThumb:false, updatedAt:1 },
    { id:"long-src", label:longName, usage:"", summary:"", defaultVp:"desktop", palettes:[], custom:true, hasThumb:false, updatedAt:2 },
  ];
  const h = createMakeHelperHarness({ customUi, initialRoute:{ view:"ui-designs", template:"quiet-product" } });
  const { window, document, ctx, ACT } = h;

  // "quiet product copy" already exists (case-insensitive) -> picks "Quiet Product Copy 2"
  ctx.render();
  await ACT["tpl-customize"]({ dataset:{ kind:"ui", id:"quiet-product" } });
  assert.equal(vm.runInContext("TPL_HELPER.ui.draft.label", ctx), "Quiet Product Copy 2");

  // Add "Quiet Product Copy 2" to custom templates -> next clone picks "Quiet Product Copy 3"
  customUi.push({ id:"qp-copy-2", label:"Quiet Product Copy 2", usage:"", summary:"", defaultVp:"desktop", palettes:[], custom:true, hasThumb:false, updatedAt:3 });
  ctx.takeCustomUiTemplates({ templates:customUi, canRun:true });
  vm.runInContext("TPL_HELPER.ui.draft = null;", ctx);
  await ACT["tpl-customize"]({ dataset:{ kind:"ui", id:"quiet-product" } });
  assert.equal(vm.runInContext("TPL_HELPER.ui.draft.label", ctx), "Quiet Product Copy 3");

  // Long label stays <= 60 chars and disambiguates numbered copies without chopping the number
  vm.runInContext("TPL_HELPER.ui.draft = null;", ctx);
  await ACT["tpl-customize"]({ dataset:{ kind:"ui", id:"long-src" } });
  const firstLongCopy = vm.runInContext("TPL_HELPER.ui.draft.label", ctx);
  assert.ok(firstLongCopy.length <= 60 && firstLongCopy.endsWith(" Copy"), `expected <=60 chars ending in Copy, got "${firstLongCopy}"`);
  customUi.push({ id:"long-copy-1", label:firstLongCopy, usage:"", summary:"", defaultVp:"desktop", palettes:[], custom:true, hasThumb:false, updatedAt:4 });
  ctx.takeCustomUiTemplates({ templates:customUi, canRun:true });
  vm.runInContext("TPL_HELPER.ui.draft = null;", ctx);
  await ACT["tpl-customize"]({ dataset:{ kind:"ui", id:"long-src" } });
  const secondLongCopy = vm.runInContext("TPL_HELPER.ui.draft.label", ctx);
  assert.ok(secondLongCopy.length <= 60 && secondLongCopy.endsWith(" Copy 2"), `expected <=60 chars ending in Copy 2, got "${secondLongCopy}"`);
  assert.notEqual(secondLongCopy.toLowerCase(), firstLongCopy.toLowerCase());

  // Live new-template heading sync when typing into #tplLabel on #tplForm[data-id="new"]
  vm.runInContext("TPL_HELPER.ui.draft = null;", ctx);
  ACT["new-ui-template"]();
  const heading = document.querySelector('#tplForm[data-id="new"] .tpl-title-row .sch-title');
  const labelInput = document.getElementById("tplLabel");
  assert.ok(heading && labelInput);
  assert.equal(heading.textContent, "New UI template");
  assert.equal(heading.classList.contains("is-auto"), true);

  labelInput.value = "Acme Design System";
  labelInput.dispatchEvent(new window.Event("input", { bubbles:true }));
  assert.equal(heading.textContent, "Acme Design System", "heading live-updates to typed label");
  assert.equal(heading.classList.contains("is-auto"), false, "removes .is-auto when label is non-empty");

  labelInput.value = "   ";
  labelInput.dispatchEvent(new window.Event("input", { bubbles:true }));
  assert.equal(heading.textContent, "New UI template", "heading falls back to placeholder title when cleared");
  assert.equal(heading.classList.contains("is-auto"), true, "restores .is-auto when label is blank");
});

test("unchanged custom template refreshes and intra-page tpl-select avoid redundant full renders", async () => {
  const harness = createMakeHelperHarness({
    initialRoute:{ view:"ui-designs", template:"precision-saas" },
  });
  const { ctx, ACT, S, apiCalls } = harness;

  ctx.render();
  harness.resetRenderCount();
  apiCalls.length = 0;

  // Taking identical list when already loaded with no error must NOT trigger redundant render()
  ctx.takeCustomUiTemplates({ templates:[], canRun:true });
  assert.equal(harness.renderCount, 0, "unchanged UI template list must not re-render open Helpers page");

  // Switching rows inside an already-open Helpers page renders once and does not force-refetch
  ACT["tpl-select"]({ dataset:{ kind:"ui", id:"quiet-product" } });
  await new Promise(r => setImmediate(r));
  assert.equal(harness.renderCount, 1, "selecting another row renders once");
  assert.equal(apiCalls.filter(c => c.url === "/ui-templates").length, 0, "selecting another row does not force-refetch /ui-templates");

  // Same for Slides
  S.route = { view:"slides", template:"investor" };
  ctx.render();
  harness.resetRenderCount();
  apiCalls.length = 0;

  ctx.takeCustomSlideTemplates({ templates:[], canRun:true });
  assert.equal(harness.renderCount, 0, "unchanged Slide template list must not re-render open Helpers page");
  ACT["tpl-select"]({ dataset:{ kind:"slides", id:"swiss-editorial" } });
  await new Promise(r => setImmediate(r));
  assert.equal(harness.renderCount, 1, "selecting another slide row renders once");
  assert.equal(apiCalls.filter(c => c.url === "/slide-templates").length, 0, "selecting another slide row does not force-refetch /slide-templates");
});
