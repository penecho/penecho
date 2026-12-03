"use strict";
require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const UI = require("../src/server/ui-templates.js");
const F = require("../src/server/project-lines/format.js");
const { jobKind } = require("../src/server/project-lines/job-kind.js");

const FORBIDDEN_BRANDS = /\b(raycast|vercel|stripe|mercury|kinfolk|monocle|pentagram|aesop|rimowa|polene|polène|mintlify|supabase|posthog|notion|figma|gumroad|hermes|hermès|nousresearch|awwwards|teenage engineering|poolsuite|dumbar|fedex|dhl)\b/i;

test("UI Design catalog lists 20 MIT-licensed brand-free templates with 4 palettes each and installs .penecho/ui-templates.md", () => {
  assert.equal(UI.UI_TEMPLATES.length, 20);
  const ids = UI.UI_TEMPLATES.map(t => t.id);
  assert.equal(new Set(ids).size, 20);
  assert.equal(UI.UI_TEMPLATE_SUBS.auto, "AI picks");
  for (const t of UI.UI_TEMPLATES) {
    assert.equal(UI.UI_TEMPLATE_SUBS[t.id], t.label);
    assert.ok(t.label.length >= 4 && t.label.length <= 24, t.label);
    assert.ok(t.usage && t.summary && t.tokens, t.id);
    assert.doesNotMatch(`${t.label} ${t.usage} ${t.summary} ${t.tokens}`, FORBIDDEN_BRANDS, `${t.id} metadata has no third-party brands`);
    assert.equal(t.palettes.length, 4, `${t.id} has 4 color palettes`);
    assert.equal(new Set(t.palettes.map(p => p.id)).size, 4, `${t.id} palette ids unique`);
    for (const p of t.palettes) {
      assert.ok(p.id && p.label && Array.isArray(p.swatches) && p.swatches.length === 4, `${t.id}/${p.id}`);
      assert.equal(UI.paletteById(t.id, p.id)?.id, p.id);
      assert.equal(UI.paletteById(t.id, p.label)?.id, p.id);
    }
    const htmlFile = UI.templateFile(t.id);
    const jpgFile = path.join(UI.TEMPLATES_DIR, `${t.id}.jpg`);
    assert.ok(htmlFile.endsWith(`${path.sep}${t.id}.html`));
    assert.ok(fs.existsSync(htmlFile), `missing template HTML ${t.id}`);
    assert.ok(fs.existsSync(jpgFile), `missing template thumbnail ${t.id}`);
    const html = fs.readFileSync(htmlFile, "utf8");
    assert.match(html.trimStart(), /^<!doctype html>/i, `${t.id} starts with doctype`);
    assert.match(html.slice(0, 220), /MIT License/i, `${t.id} carries MIT license comment`);
    assert.match(html, /<html\b[^>]*\bdata-penecho-prototype\b/i, `${t.id} has data-penecho-prototype`);
    assert.match(html, /penecho-ui-palette/, `${t.id} supports live palette postMessage switching`);
    for (const p of t.palettes.slice(1)) {
      assert.ok(html.includes(p.id), `${t.id} defines palette ${p.id}`);
    }
    assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\/|url\(\s*["']?https?:\/\//i, `${t.id} has no external network assets`);
    assert.doesNotMatch(html.replace(/linear-gradient/gi, ""), FORBIDDEN_BRANDS, `${t.id} HTML has no third-party brands`);
    assert.ok(Buffer.byteLength(html) <= 65000, `${t.id} stays compact`);
    assert.ok(fs.statSync(jpgFile).size > 2000 && fs.statSync(jpgFile).size < 80000, `${t.id} jpg size`);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-uit-"));
  try {
    assert.equal(UI.installUiTemplateRules(dir), true);
    assert.equal(UI.installUiTemplateRules(dir), false, "second install is a cached no-op");
    const written = fs.readFileSync(path.join(dir, UI.RULES_NAME), "utf8");
    assert.match(written, /# PenEcho UI Design Templates \(MIT License\)/);
    assert.doesNotMatch(written, FORBIDDEN_BRANDS, "ui-templates.md contains no third-party brands");
    for (const t of UI.UI_TEMPLATES) assert.ok(written.includes(t.label), t.label);
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test("format.js round-trips UI Design Make lines with optional color palettes and gives concrete agent instructions", () => {
  const line = F.makeLine({ kind:"ui", sub:"precision-saas" });
  assert.equal(line, "> Make · UI Design · Precision SaaS");
  const parsed = F.makeOfBody(`Build our SaaS landing page.\n\n${line}`);
  assert.deepEqual(parsed, { kind:"ui", sub:"precision-saas", label:"UI Design", subLabel:"Precision SaaS" });

  const coloredLine = F.makeLine({ kind:"ui", sub:"research-lab", color:"parchment-crimson" });
  assert.equal(coloredLine, "> Make · UI Design · Research Lab · Parchment Crimson");
  const parsedColored = F.makeOfBody(`Build an AI research lab site.\n\n${coloredLine}`);
  assert.deepEqual(parsedColored, {
    kind:"ui",
    sub:"research-lab",
    label:"UI Design",
    subLabel:"Research Lab",
    color:"parchment-crimson",
    colorLabel:"Parchment Crimson",
  });

  const saySpecific = F.makeSay(
    { kind:"ui", sub:"hardware-showcase", color:"bronze-ivory" },
    "/docs/files/launch",
    "/docs/.penecho/ppt-slides.md",
    "",
    "/docs/.penecho/design-prototype.md",
    "/docs/.penecho/ui-templates.md"
  );
  assert.match(saySpecific, /Hardware Showcase/);
  assert.match(saySpecific, /hardware-showcase/);
  assert.match(saySpecific, /Bronze Ivory/);
  assert.match(saySpecific, /data-palette="bronze-ivory"/);
  assert.match(saySpecific, /#B86B35/);
  assert.match(saySpecific, /\/docs\/\.penecho\/ui-templates\.md/);
  assert.match(saySpecific, /name\.html/);
  assert.match(saySpecific, /do NOT put the HTML on a Canvas unless they explicitly asked/i);

  const sayAuto = F.makeSay({ kind:"ui", sub:"auto" }, "/docs/files/launch", "/docs/.penecho/ppt-slides.md");
  assert.match(sayAuto, /ui-templates\.md/);
  assert.match(sayAuto, /name\.html/);
  assert.match(sayAuto, /do NOT put the HTML on a Canvas unless they explicitly asked/i);
  assert.match(sayAuto, /pick the closest template/);

  assert.equal(jobKind("Build a landing page", { make:{ kind:"ui", sub:"fintech-clarity", color:"nordic-teal" } }).kind, "design");
});

test("composer + menu offers 20 UI Design templates with color palettes and live Template Gallery", () => {
  const { window, document } = require("./helpers/dom.js").parseHTML('<html><body><div id="app"></div><div id="lightbox" hidden></div></body></html>');
  let plusMenu = null;
  const posted = [];
  const ctx = vm.createContext({
    window, document, console, setTimeout, clearTimeout, addEventListener: () => {},
    ICONS: {}, ACT: {}, S: { comp: {}, cur: "p1", route: { view: "line", line: "l1" } },
    HOSTED: false, EMBED: false,
    $: (s, r = document) => r.querySelector(s),
    $$: (s, r = document) => [...r.querySelectorAll(s)],
    esc: s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])),
    ic: name => `<svg data-ic="${name}"></svg>`,
    can: () => true,
    project: () => ({ id: "p1", lines: [] }),
    detectPath: () => ({ kind: "line", stay: true }),
    boxTarget: () => null,
    branchPicker: () => "",
    openMenu: (_el, items) => { plusMenu = items; },
    closeMenu: () => {},
    closeLightbox: () => {
      const b = document.querySelector("#lightbox");
      b.hidden = true;
      b.innerHTML = "";
      b.dispatchEvent(new window.Event("penecho-lightbox-closed"));
    },
    getComputedStyle: () => ({ lineHeight: "22", paddingTop: "0", paddingBottom: "0", paddingRight: "0" }),
    navigator: { platform: "MacIntel", userAgent: "Mac" },
  });
  for (const file of ["composer.js", "make.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines", file), "utf8"), ctx);
  }
  document.querySelector("#app").innerHTML = ctx.composerHTML("line-box", { placeholder: "Ask…", preview: true, on: "step", topic: "l1" });
  const form = document.querySelector(".composer");
  ctx.syncComposer(form);

  ctx.ACT["cmp-plus"](form.querySelector(".cmp-plus"));
  const uiItem = plusMenu.find(i => i.label === "UI Design");
  assert.ok(uiItem, "UI Design is present in the + menu");
  uiItem.fn();

  assert.equal(form.querySelector(".cmp-chip").textContent, "UI Design");
  assert.equal(form.querySelectorAll('.cmp-kind[data-act="make-kind"]').length, 21, "AI picks + 20 UI templates");
  assert.equal(form.querySelectorAll('[data-act="ui-preview"]').length, 20, "each template card has a preview trigger");
  assert.equal(form.querySelectorAll('[data-act="make-color"]').length, 0, "AI picks shows no palette bar");

  // Select Research Lab in composer and verify 4 color palette buttons appear
  ctx.ACT["make-kind"](form.querySelector('[data-act="make-kind"][data-sub="research-lab"]'));
  assert.equal(form.querySelectorAll('[data-act="make-color"]').length, 4, "4 palettes shown for selected template");
  ctx.ACT["make-color"](form.querySelector('[data-act="make-color"][data-color="parchment-crimson"]'));
  assert.deepEqual({ ...ctx.S.comp["line-box"].flags.make }, { kind:"ui", sub:"research-lab", color:"parchment-crimson" });

  // Open live Template Gallery on Fintech Clarity
  ctx.ACT["ui-preview"](form.querySelector('[data-act="ui-preview"][data-sub="fintech-clarity"]'));
  const lb = document.querySelector("#lightbox");
  assert.equal(lb.hidden, false);
  const frame = lb.querySelector(".uit-frame");
  assert.match(frame.getAttribute("src"), /lines\/ui-templates\/fintech-clarity\.html\?palette=aurora-indigo$/);
  assert.equal(frame.getAttribute("sandbox"), "allow-scripts");
  assert.equal(lb.querySelectorAll('[data-act="ui-gal-color"]').length, 4, "gallery shows 4 color palettes");

  // Switching color in gallery posts a live message without reloading the iframe
  Object.defineProperty(frame, "contentWindow", { value: { postMessage: (msg, origin) => posted.push({ msg, origin }) }, configurable: true });
  ctx.ACT["ui-gal-color"](lb.querySelector('[data-act="ui-gal-color"][data-color="nordic-teal"]'));
  assert.equal(lb.querySelector(".uit-frame"), frame, "color toggle preserves live iframe");
  assert.deepEqual({ msg: { ...posted[0].msg }, origin: posted[0].origin }, { msg: { type: "penecho-ui-palette", palette: "nordic-teal" }, origin: "*" });

  // Switch viewport to tablet (without reloading the iframe) and step to next template (Editorial Magazine)
  ctx.ACT["ui-gal-vp"](lb.querySelector('[data-act="ui-gal-vp"][data-vp="tablet"]'));
  assert.ok(lb.querySelector(".uit-stage").classList.contains("is-tablet"));
  assert.equal(lb.querySelector(".uit-frame"), frame, "viewport toggle preserves live iframe state");
  ctx.ACT["ui-gal-step"](lb.querySelector('[data-act="ui-gal-step"][data-d="1"]'));
  assert.match(lb.querySelector(".uit-frame").getAttribute("src"), /lines\/ui-templates\/editorial-magazine\.html\?palette=alabaster-vermilion$/);

  // Switch editorial-magazine color to nocturne-ochre and click Use template
  ctx.ACT["ui-gal-color"](lb.querySelector('[data-act="ui-gal-color"][data-color="nocturne-ochre"]'));
  ctx.ACT["ui-gal-use"]();
  assert.equal(lb.hidden, true);
  assert.deepEqual({ ...ctx.S.comp["line-box"].flags.make }, { kind: "ui", sub: "editorial-magazine", color: "nocturne-ochre" });
  assert.equal(form.querySelector('[data-sub="editorial-magazine"]').getAttribute("aria-checked"), "true");
  assert.equal(form.querySelector('[data-act="make-color"][data-color="nocturne-ochre"]').getAttribute("aria-checked"), "true");
});

test("Quick Start calm + panel shows 20 MIT UI templates with 4 color dots, opens live interactive HTML preview, and folds mode switch", () => {
  const { parseHTML } = require("./helpers/dom.js");
  const proj = { id:"p1", name:"PenEcho", color:"#2563eb", code:"/tmp/p1", docsPath:"/tmp/docs", lastOpenedAt:100 };
  const S = { projects:[proj], data:{ p1:{ ...proj, git:false, lines:[], landed:[], backlog:[], branches:{} } }, cur:"p1", route:{ view:"home" }, comp:{}, quickStart:true };
  const posted = [];
  const storage = new Map();
  const makeQuickStartCtx = () => {
    const { window, document } = parseHTML('<html><body><main id="view"></main><div id="lightbox" hidden></div></body></html>');
    const c = vm.createContext({
      window, document, console, setTimeout, clearTimeout, addEventListener: () => {},
      ICONS: {}, ACT: {}, S, HOSTED: false, EMBED: false,
      $: (s, r = document) => r.querySelector(s),
      $$: (s, r = document) => [...r.querySelectorAll(s)],
      esc: s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch])),
      ic: name => `<svg data-ic="${name}"></svg>`,
      glyph: () => "<i class='pglyph'>P</i>",
      can: () => true,
      project: () => S.data.p1,
      detectPath: () => ({ kind: "line", stay: true }),
      boxTarget: () => null,
      branchPicker: () => "",
      openMenu: () => {},
      closeMenu: () => {},
      wireComposers: () => {},
      refreshChrome: () => {},
      unmountLine: () => {},
      SHEET: null,
      toast: () => {},
      orchPresets: () => [{ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }],
      orchChosen: () => ({ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }),
      orchAgentLabel: p => p.name,
      orchAgentInnerHTML: (_p, label) => `<span>${label}</span>`,
      orchGearHTML: () => "",
      orchSettings: () => ({}),
      closeLightbox: () => {
        const b = document.querySelector("#lightbox");
        b.hidden = true;
        b.innerHTML = "";
        b.dispatchEvent(new window.Event("penecho-lightbox-closed"));
      },
      getComputedStyle: () => ({ lineHeight: "22", paddingTop: "0", paddingBottom: "0", paddingRight: "0" }),
      location: { hash: "#start/p1" },
      history: { replaceState: () => {} },
      localStorage: {
        getItem: k => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); },
      },
      navigator: { platform: "MacIntel", userAgent: "Mac" },
    });
    for (const file of ["composer.js", "make.js", "quick-line.js"]) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines", file), "utf8"), c);
    }
    return { ctx: c, document, window };
  };

  // First time ever entering Quick Start: + panel auto-expands immediately and remembers that it has been shown.
  const first = makeQuickStartCtx();
  const firstView = first.document.getElementById("view");
  first.ctx.renderQuickStart(firstView);
  assert.equal(firstView.querySelector("#qsAddShell").dataset.open, "true", "+ panel auto-expands on first entry");
  assert.equal(firstView.querySelector("#qsHowShell").dataset.open, "false", "mode bar folds out while + panel is auto-expanded");
  assert.equal(firstView.querySelector('[data-act="qs-plus"]').getAttribute("aria-expanded"), "true");
  assert.equal(firstView.querySelectorAll('#qsAdd [data-act="qs-add-tab"]').length, 5, "all 5 categories visible on first entry");
  assert.equal(firstView.querySelectorAll('#qsAdd .qs-card[data-card-kind="ui"]').length, 20, "all 20 UI templates shown on first entry");
  assert.equal(storage.get("penecho-quick-start-add-seen-v1"), "1", "marks first-visit expansion as seen in storage");

  // Staying on the page across a background refresh keeps the panel expanded on that first visit.
  first.ctx.renderQuickStart(firstView);
  assert.equal(firstView.querySelector("#qsAddShell").dataset.open, "true", "refresh on same visit preserves expanded state");

  // Leaving and re-entering the page in the same session never auto-opens again.
  firstView.innerHTML = "";
  first.ctx.renderQuickStart(firstView);
  assert.equal(firstView.querySelector("#qsAddShell").dataset.open, "false", "re-entering in same session stays collapsed");
  assert.equal(firstView.querySelector("#qsHowShell").dataset.open, "true", "mode bar is visible on re-entry");
  assert.equal(firstView.querySelector('[data-act="qs-plus"]').getAttribute("aria-expanded"), "false");

  // Reloading into a fresh context after the first visit also stays collapsed by default.
  const reloaded = makeQuickStartCtx();
  const ctx = reloaded.ctx;
  const document = reloaded.document;
  const view = document.getElementById("view");
  ctx.renderQuickStart(view);

  const addShell = view.querySelector("#qsAddShell");
  const howShell = view.querySelector("#qsHowShell");
  const plusBtn = view.querySelector('[data-act="qs-plus"]');
  assert.equal(addShell.dataset.open, "false", "+ panel stays collapsed after first visit");
  assert.equal(howShell.dataset.open, "true", "mode bar starts visible after first visit");
  assert.equal(plusBtn.getAttribute("aria-expanded"), "false");

  // Open calm unified + panel
  ctx.ACT["qs-plus"](plusBtn);
  assert.equal(addShell.dataset.open, "true", "+ panel expands");
  assert.equal(howShell.dataset.open, "false", "mode bar smoothly folds out");
  assert.equal(plusBtn.getAttribute("aria-expanded"), "true");
  assert.equal(view.querySelectorAll('#qsAdd [data-act="qs-add-tab"]').length, 5, "all 5 categories visible as tabs");
  assert.equal(view.querySelectorAll('#qsAdd .qs-card[data-card-kind="ui"]').length, 20, "all 20 UI templates shown");
  assert.equal(view.querySelectorAll('#qsAdd .qs-card[data-card-sub="research-lab"] [data-act="qs-card-color"]').length, 4, "4 interactive color dots per card");

  // Click a color dot on Research Lab card, then click its thumbnail -> opens live original HTML preview in that exact color!
  const crimsonDot = view.querySelector('#qsAdd [data-act="qs-card-color"][data-sub="research-lab"][data-color="parchment-crimson"]');
  ctx.ACT["qs-card-color"](crimsonDot);
  const thumb = view.querySelector('#qsAdd .qs-card[data-card-sub="research-lab"] .qs-card-thumb');
  assert.equal(thumb.dataset.color, "parchment-crimson");
  ctx.ACT["ui-preview"](thumb);

  const lb = document.getElementById("lightbox");
  assert.equal(lb.hidden, false);
  const frame = lb.querySelector(".uit-frame");
  assert.ok(frame, "UI preview uses live HTML iframe, not a static image");
  assert.match(frame.getAttribute("src"), /lines\/ui-templates\/research-lab\.html\?palette=parchment-crimson$/);
  assert.equal(frame.getAttribute("sandbox"), "allow-scripts");

  // Live color switch via postMessage and click Use template -> selects template + color and collapses + panel
  Object.defineProperty(frame, "contentWindow", { value: { postMessage: (msg, origin) => posted.push({ msg, origin }) }, configurable: true });
  ctx.ACT["ui-gal-color"](lb.querySelector('[data-act="ui-gal-color"][data-color="terminal-amber"]'));
  assert.deepEqual(JSON.parse(JSON.stringify(posted[0])), { msg: { type: "penecho-ui-palette", palette: "terminal-amber" }, origin: "*" });
  ctx.ACT["ui-gal-use"]();

  assert.equal(lb.hidden, true);
  assert.equal(addShell.dataset.open, "false", "selecting template collapses + panel");
  assert.equal(howShell.dataset.open, "true", "mode bar returns");
  assert.deepEqual({ ...S.comp["quick-start"].flags.make }, { kind: "ui", sub: "research-lab", color: "terminal-amber" });
  assert.match(view.querySelector(".qs-make-chip").textContent, /Research Lab.*Terminal Amber/);
  assert.equal(view.querySelectorAll('.qs-make-colors [data-act="make-color"]').length, 4, "inline 4-color bar appears in composer");

  // Switch to Diagram tab and preview Architecture in lightbox
  ctx.ACT["qs-plus"](plusBtn);
  ctx.ACT["qs-add-tab"](view.querySelector('[data-act="qs-add-tab"][data-tab="diagram"]'));
  assert.equal(view.querySelectorAll('#qsAdd .qs-card[data-card-kind="diagram"]').length, 3);
  ctx.ACT["qs-preview-kind"](view.querySelector('#qsAdd .qs-card[data-card-sub="architecture"] .qs-card-thumb'));
  assert.equal(lb.hidden, false);
  assert.ok(lb.querySelector(".qs-lb"));
  ctx.ACT["mk-lb-use"]();
  assert.equal(lb.hidden, true);
  assert.deepEqual({ ...S.comp["quick-start"].flags.make }, { kind: "diagram", sub: "architecture" });

  // GPU FLIP animation & rapid toggle interruptibility: uses WAAPI transform/clipPath/opacity and clears .is-closing cleanly
  const animCalls = [];
  const makeMockAnim = (el, keyframes, opts) => {
    const rec = { el: el.id || el.className, keyframes, opts, cancelled: false, onfinish: null, oncancel: null };
    animCalls.push(rec);
    return {
      set onfinish(fn) { rec.onfinish = fn; },
      set oncancel(fn) { rec.oncancel = fn; },
      cancel() { rec.cancelled = true; rec.oncancel?.(); },
    };
  };
  const form = view.querySelector(".composer");
  const hero = view.querySelector(".qs-hero");
  let openLayout = false;
  form.getBoundingClientRect = () => ({ top: openLayout ? 120 : 320, left: 200, width: 696, height: 112 });
  howShell.getBoundingClientRect = () => ({ top: 446, left: 200, width: 696, height: 64 });
  addShell.getBoundingClientRect = () => ({ top: 242, left: 176, width: 744, height: 520 });
  for (const el of [hero, form, addShell, howShell]) {
    el.animate = (kf, opts) => makeMockAnim(el, kf, opts);
  }
  const origSync = ctx.qsSyncAddShells;
  ctx.qsSyncAddShells = r => { origSync(r); openLayout = addShell.dataset.open === "true"; };
  ctx.ACT["qs-plus"](plusBtn);
  assert.equal(addShell.dataset.open, "true");
  assert.ok(animCalls.some(a => a.el === "qsAddShell" && a.keyframes.some(k => k.clipPath)), "open animates #qsAddShell via GPU clip-path + transform");
  assert.ok(howShell.classList.contains("is-closing"), "outgoing mode bar pins out-of-flow while fading out");
  // Rapid close mid-flight cancels prior animations cleanly and pins #qsAddShell out-of-flow
  const beforeCloseCount = animCalls.length;
  ctx.ACT["qs-plus"](plusBtn);
  assert.equal(addShell.dataset.open, "false");
  assert.ok(animCalls.slice(0, beforeCloseCount).every(a => a.cancelled), "rapid toggle cancels in-flight animations cleanly");
  assert.ok(addShell.classList.contains("is-closing"), "closing + panel pins out-of-flow without affecting scrollHeight");
  for (const a of animCalls.slice(beforeCloseCount)) a.onfinish?.();
  assert.equal(addShell.classList.contains("is-closing"), false, "closing class clears on animation finish");
  ctx.qsSyncAddShells = origSync;
});

test("Line detail page displays designed standalone HTML pages as direct visual preview cards that open interactively", () => {
  const { window, document } = require("./helpers/dom.js").parseHTML('<html><body><div id="linePage"></div><div id="lightbox" hidden></div></body></html>');
  const opened = [];
  const p = {
    id: "p1",
    name: "Demo",
    files: [
      { path: "files/design-landing/landing.html", kind: "page", title: "Kestrel Landing", mtime: 12345 },
      { path: "files/design-landing/pricing.html", kind: "page", title: "Kestrel Pricing", mtime: 12346 },
    ],
    pictures: [],
    lines: [],
  };
  const l = {
    id: "design-landing",
    slug: "design-landing",
    title: "Landing page",
    ask: { files: [], later: [] },
    pictures: [],
    stations: [],
    archived: false,
    closed: false,
  };
  const s = {
    id: "work-1",
    kind: "work",
    state: "done",
    detail: "works/design-landing/work-1.md",
    out: "Designed landing and pricing pages.",
    pictures: [],
    outputs: [
      { kind: "page", path: "files/design-landing/landing.html", title: "Kestrel Landing" },
      { kind: "page", path: "files/design-landing/pricing.html", title: "Kestrel Pricing" },
    ],
  };
  l.stations = [s];
  const ctx = vm.createContext({
    window, document, console, setTimeout, clearTimeout, addEventListener: () => {},
    ICONS: {}, ACT: {}, SEND: {}, S: { cur: "p1", route: { view: "line", line: "design-landing" }, resultMode: "read", comp: {} },
    HOSTED: false, EMBED: false,
    $: (sel, r = document) => r.querySelector(sel),
    $$: (sel, r = document) => [...r.querySelectorAll(sel)],
    esc: v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])),
    ic: name => `<svg data-ic="${name}"></svg>`,
    pathFor: id => `/projects/${id}`,
    fileUrl: (_p, rel) => `/api/lines/projects/p1/file?path=${encodeURIComponent(rel)}`,
    assetUrl: (_p, rel) => `/api/lines/projects/p1/file?path=${encodeURIComponent(rel)}`,
    fileEntry: (_p, rel) => p.files.find(f => f.path === rel) || null,
    canvasByPath: () => null,
    fvItem: (_p, rel) => { const f = p.files.find(x => x.path === rel); return f ? { ...f, key: f.path } : null; },
    flPageUrl: (_p, it) => `/api/lines/projects/p1/file?path=${encodeURIComponent(it.path)}`,
    fvScopeKeys: (_p, els) => els.map(e => e.dataset.path),
    fvOpen: (_p, key, opts) => { opened.push({ rel: key, scope: opts?.scope || null }); },
    project: () => p,
    lineById: () => l,
    LINE_STATUS: { isYours: () => false, isWork: x => x.kind === "work", markdownLinks: () => [] },
    sayHTML: t => `<p>${t}</p>`,
    replaceMarkdownLinks: t => t,
    inlineMd: t => t,
    holdMath: t => t,
    unhold: t => t,
    workFileAnchor: () => "",
    linkedPath: (_d, href) => href,
    mdSection: () => "",
    stopWhyWords: () => "",
    topicChooserHTML: () => "",
    openQuestions: () => [],
    isWaitingReplyLine: () => false,
    isReviewed: () => false,
    workReviewButtonHTML: () => "",
    orchRateCardHTML: () => "",
    rateBoxHTML: () => "",
    STATE_COLOR: {},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/line.js"), "utf8"), ctx);

  const resHtml = ctx.resultHTML(p, l, s, null);
  const outHtml = ctx.outputsHTML(p, l, s, []);
  document.getElementById("linePage").innerHTML = `<div id="lppResult">${resHtml}</div><div class="work-out">${outHtml}</div>`;

  const panelCards = document.querySelectorAll("#lppResult .result-pages .lp-page-card");
  assert.equal(panelCards.length, 2, "both designed HTML pages show as direct visual cards along with the result");
  assert.equal(document.querySelectorAll('#lppResult .result-pages .fl-page-preview[data-page-url]').length, 2, "each card mounts a live scaled HTML preview");
  assert.equal(document.querySelectorAll(".work-out .lp-page-cards .lp-page-card").length, 2, "Work card also displays direct visual preview cards");

  const firstBtn = document.querySelector('#lppResult [data-act="open-page"]');
  ctx.ACT["open-page"](firstBtn);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].rel, "files/design-landing/landing.html");
  assert.deepEqual([...opened[0].scope.keys], ["files/design-landing/landing.html", "files/design-landing/pricing.html"], "popup viewer keeps all designed pages in Prev/Next scope");
});

test("server serves all 20 /lines/ui-templates/*.html with same-origin framing and sandboxed inline CSP", async () => {
  const root = path.join(__dirname, "..");
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-uit-srv-"));
  const child = spawn(process.execPath, [path.join(root, "server.js")], {
    cwd: root,
    env: {
      ...process.env,
      PORT: "0",
      HOST: "127.0.0.1",
      PENECHO_STATE_DIR: stateDir,
      PENECHO_NO_CLOUD_CONNECT: "1",
      PENECHO_OPEN: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  try {
    const origin = await new Promise((resolve, reject) => {
      let out = "", err = "";
      const timer = setTimeout(() => reject(new Error(`Server did not start.\n${out}\n${err}`)), 10000);
      child.stdout.on("data", chunk => {
        out += chunk.toString("utf8");
        const m = out.match(/PenEcho: http:\/\/[^:]+:(\d+)/);
        if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); }
      });
      child.stderr.on("data", chunk => { err += chunk.toString("utf8"); });
      child.once("exit", code => { clearTimeout(timer); reject(new Error(`Server exited (${code}).\n${out}\n${err}`)); });
    });

    for (const t of UI.UI_TEMPLATES) {
      const res = await fetch(`${origin}/lines/ui-templates/${t.id}.html`);
      assert.equal(res.status, 200, `${t.id}.html returns 200`);
      assert.match(res.headers.get("content-type") || "", /text\/html/i);
      const csp = res.headers.get("content-security-policy") || "";
      assert.match(csp, /\bframe-ancestors 'self'(?:;|$)/, `${t.id} allows same-origin framing`);
      assert.doesNotMatch(csp, /\bframe-ancestors 'none'(?:;|$)/, `${t.id} must not deny framing`);
      assert.match(csp, /\bsandbox allow-scripts(?:;|$)/, `${t.id} stays sandboxed without allow-same-origin`);
      assert.match(csp, /\bstyle-src 'unsafe-inline'(?:;|$)/, `${t.id} allows inline template styles`);
      assert.match(csp, /\bscript-src 'unsafe-inline'(?:;|$)/, `${t.id} allows inline template scripts`);
      assert.match(csp, /\bconnect-src 'none'(?:;|$)/, `${t.id} forbids network connections`);
      assert.doesNotMatch(csp, /\ballow-same-origin\b/, `${t.id} keeps opaque origin`);
    }
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve => child.once("exit", resolve));
    fs.rmSync(stateDir, { recursive:true, force:true });
  }
});
