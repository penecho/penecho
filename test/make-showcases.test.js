"use strict";
require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const SHOWCASE_DIR = path.join(__dirname, "../public/lines/showcases");
const EXPECTED_SHOWCASES = [
  { kind: "diagram", sub: "architecture" },
  { kind: "diagram", sub: "workflow" },
  { kind: "diagram", sub: "sequence" },
  { kind: "explorer", sub: "explain" },
  { kind: "explorer", sub: "process" },
  { kind: "explorer", sub: "try" },
  { kind: "card", sub: "knowledge" },
  { kind: "card", sub: "flashcards" },
  { kind: "card", sub: "work" },
];

const FORBIDDEN_BRANDS = /\b(apple|iphone|macbook|stripe|linear\.app|figma|notion|vercel|openai|anthropic|google|microsoft|amazon|aws|tesla|spacex|bloomberg|reuters|raycast|supabase|posthog|gumroad)\b/i;

test("all 9 Diagram, Explorer, and Note card showcases exist as MIT-licensed, offline interactive HTML + JPG thumbnails", () => {
  for (const { kind, sub } of EXPECTED_SHOWCASES) {
    const base = `${kind}-${sub}`;
    const htmlFile = path.join(SHOWCASE_DIR, `${base}.html`);
    const jpgFile = path.join(SHOWCASE_DIR, `${base}.jpg`);
    assert.ok(fs.existsSync(htmlFile), `missing showcase HTML ${base}.html`);
    assert.ok(fs.existsSync(jpgFile), `missing showcase thumbnail ${base}.jpg`);

    const html = fs.readFileSync(htmlFile, "utf8");
    assert.match(html.trimStart(), /^<!doctype html>/i, `${base} starts with doctype`);
    assert.match(html.slice(0, 240), /MIT License/i, `${base} carries MIT license comment`);
    assert.match(html, /<script[\s>]/i, `${base} is interactive, not a static image`);
    assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\/|url\(\s*["']?https?:\/\//i, `${base} has no external network assets`);
    assert.doesNotMatch(html.replace(/linear-gradient|-apple-system|Microsoft YaHei/gi, ""), FORBIDDEN_BRANDS, `${base} has no third-party brands`);
    assert.ok(Buffer.byteLength(html) <= 65000, `${base} stays compact (${Buffer.byteLength(html)} bytes)`);

    const jpgSize = fs.statSync(jpgFile).size;
    assert.ok(jpgSize > 2000 && jpgSize < 160000, `${base}.jpg size (${jpgSize} bytes)`);
  }
});

test("Quick Start + panel places Slides second and renders real interactive showcases for Diagram, Explorer, and Note card", () => {
  const { window, document } = require("./helpers/dom.js").parseHTML('<html><body><main id="view"></main><div id="lightbox" hidden></div></body></html>');
  const proj = { id: "p1", name: "PenEcho", color: "#2563eb", code: "/tmp/p1", docsPath: "/tmp/docs", lastOpenedAt: 100 };
  const S = { projects: [proj], data: { p1: { ...proj, git: false, lines: [], landed: [], backlog: [], branches: {} } }, cur: "p1", route: { view: "home" }, comp: {}, quickStart: true };
  const ctx = vm.createContext({
    window, document, console, setTimeout, clearTimeout, addEventListener: () => {},
    ICONS: {}, ACT: {}, S, HOSTED: false, EMBED: false,
    $: (s, r = document) => r.querySelector(s),
    $$: (s, r = document) => [...r.querySelectorAll(s)],
    esc: s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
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
    orchPresets: () => [{ id: "pre-1", name: "Antigravity", agent: "antigravity", available: true }],
    orchChosen: () => ({ id: "pre-1", name: "Antigravity", agent: "antigravity", available: true }),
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
    localStorage: { getItem: () => null, setItem: () => {} },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
  });
  for (const file of ["composer.js", "make.js", "quick-line.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines", file), "utf8"), ctx);
  }
  const view = document.getElementById("view");
  ctx.renderQuickStart(view);
  assert.equal(view.querySelector("#qsAddShell").dataset.open, "true", "+ panel auto-expands on first visit");

  // 1. Slides is second right after UI Design
  const tabs = [...view.querySelectorAll('#qsAdd [data-act="qs-add-tab"]')].map(el => el.dataset.tab);
  assert.deepEqual(tabs, ["ui", "slides", "diagram", "explorer", "card"], "Slides is the second tab");

  // 2. Diagram, Explorer, and Note card render real showcase thumbnails and open live sandboxed iframes
  // Explorer specifically has 3 Visual Explorer showcases and no Prototype option (UI Design covers prototypes).
  assert.deepEqual(
    [...vm.runInContext("MAKES.explorer.kinds.map(k => k.id)", ctx)],
    ["explain", "process", "try"],
    "Explorer offers 3 Visual Explorer showcases and removes Prototype"
  );
  const lb = document.getElementById("lightbox");
  for (const [kind, firstSub, nextSub] of [
    ["diagram", "architecture", "workflow"],
    ["explorer", "explain", "process"],
    ["card", "knowledge", "flashcards"],
  ]) {
    ctx.ACT["qs-add-tab"](view.querySelector(`[data-act="qs-add-tab"][data-tab="${kind}"]`));
    const cards = [...view.querySelectorAll(`#qsAdd .qs-card[data-card-kind="${kind}"]`)];
    assert.equal(cards.length, 3, `${kind} renders 3 showcase cards`);
    for (const card of cards) {
      const sub = card.dataset.cardSub;
      const img = card.querySelector(".qs-card-thumb img");
      assert.ok(img, `${kind}/${sub} card uses a real rendered showcase thumbnail`);
      assert.equal(img.getAttribute("src"), `lines/showcases/${kind}-${sub}.jpg`);
    }

    ctx.ACT["qs-preview-kind"](view.querySelector(`#qsAdd .qs-card[data-card-sub="${firstSub}"] .qs-card-thumb`));
    assert.equal(lb.hidden, false);
    assert.ok(lb.querySelector(".uit-modal.qs-lb.is-showcase"), `${kind} opens full interactive showcase gallery`);
    const frame = lb.querySelector("iframe.showcase-frame");
    assert.ok(frame, `${kind} mounts a live interactive iframe showcase`);
    assert.equal(frame.getAttribute("src"), `lines/showcases/${kind}-${firstSub}.html`);
    assert.equal(frame.getAttribute("sandbox"), "allow-scripts");
    assert.equal(lb.querySelectorAll('[data-act="mk-lb-pick"]').length, 3, `${kind} rail lists all 3 showcases`);

    // Step to next showcase and select it
    ctx.ACT["mk-lb-step"](lb.querySelector('[data-act="mk-lb-step"][data-d="1"]'));
    assert.equal(lb.querySelector("iframe.showcase-frame").getAttribute("src"), `lines/showcases/${kind}-${nextSub}.html`);

    ctx.ACT["mk-lb-use"]();
    assert.equal(lb.hidden, true);
    assert.deepEqual({ ...S.comp["quick-start"].flags.make }, { kind, sub: nextSub });
    ctx.ACT["qs-plus"](view.querySelector('[data-act="qs-plus"]'));
  }
});

test("server serves all 9 /lines/showcases/*.html with same-origin framing and sandboxed inline CSP", async () => {
  const root = path.join(__dirname, "..");
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-showcases-srv-"));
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

    for (const { kind, sub } of EXPECTED_SHOWCASES) {
      const name = `${kind}-${sub}.html`;
      const res = await fetch(`${origin}/lines/showcases/${name}`);
      assert.equal(res.status, 200, `${name} returns 200`);
      assert.match(res.headers.get("content-type") || "", /text\/html/i);
      const csp = res.headers.get("content-security-policy") || "";
      assert.match(csp, /\bframe-ancestors 'self'(?:;|$)/, `${name} allows same-origin framing`);
      assert.doesNotMatch(csp, /\bframe-ancestors 'none'(?:;|$)/, `${name} must not deny framing`);
      assert.match(csp, /\bsandbox allow-scripts(?:;|$)/, `${name} stays sandboxed without allow-same-origin`);
      assert.match(csp, /\bstyle-src 'unsafe-inline'(?:;|$)/, `${name} allows inline styles`);
      assert.match(csp, /\bscript-src 'unsafe-inline'(?:;|$)/, `${name} allows inline scripts`);
      assert.match(csp, /\bconnect-src 'none'(?:;|$)/, `${name} forbids network connections`);
      assert.doesNotMatch(csp, /\ballow-same-origin\b/, `${name} keeps opaque origin`);
    }
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve => child.once("exit", resolve));
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});
