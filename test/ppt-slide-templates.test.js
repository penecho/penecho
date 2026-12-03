"use strict";
require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const SLIDES = require("../src/server/slide-templates-catalog.js");
const F = require("../src/server/project-lines/format.js");

const FORBIDDEN_BRANDS = /\b(apple|iphone|macbook|mckinsey|bcg|bain|goldman|morgan stanley|jpmorgan|stripe|linear\.app|figma|notion|vercel|openai|anthropic|google|microsoft|amazon|aws|hermes|hermès|nike|louis vuitton|chanel|tesla|spacex|bloomberg|reuters|iqvia|raycast|supabase|posthog|gumroad|monocle|kinfolk|pentagram|aesop|rimowa|polene|polène|fedex|dhl|oecd|g7|oxford|cambridge|bauhaus)\b/i;

test("Slides catalog lists 13 MIT-licensed brand-free 5-slide templates with 4 palettes each and installs .penecho/slide-templates.md", () => {
  assert.equal(SLIDES.SLIDE_TEMPLATES.length, 13);
  const ids = SLIDES.SLIDE_TEMPLATES.map(t => t.id);
  assert.equal(new Set(ids).size, 13);
  assert.equal(SLIDES.SLIDE_TEMPLATE_SUBS.auto, "AI picks");
  for (const t of SLIDES.SLIDE_TEMPLATES) {
    assert.equal(SLIDES.SLIDE_TEMPLATE_SUBS[t.id], t.label);
    assert.ok(t.label.length >= 4 && t.label.length <= 24, t.label);
    assert.ok(t.usage && t.summary && t.tokens, t.id);
    assert.equal(t.slides.length, 5, `${t.id} lists 5 slide labels`);
    assert.doesNotMatch(`${t.label} ${t.usage} ${t.summary} ${t.tokens} ${t.slides.join(" ")}`, FORBIDDEN_BRANDS, `${t.id} metadata has no third-party brands`);
    assert.equal(t.palettes.length, 4, `${t.id} has 4 color palettes`);
    assert.equal(new Set(t.palettes.map(p => p.id)).size, 4, `${t.id} palette ids unique`);
    for (const p of t.palettes) {
      assert.ok(p.id && p.label && Array.isArray(p.swatches) && p.swatches.length === 4, `${t.id}/${p.id}`);
      assert.equal(SLIDES.paletteById(t.id, p.id)?.id, p.id);
      assert.equal(SLIDES.paletteById(t.id, p.label)?.id, p.id);
    }
    const htmlFile = SLIDES.templateFile(t.id);
    const jpgFile = path.join(SLIDES.TEMPLATES_DIR, `${t.id}.jpg`);
    const sheetFile = SLIDES.templateSheetFile(t.id);
    assert.ok(htmlFile.endsWith(`${path.sep}${t.id}.html`));
    assert.ok(fs.existsSync(htmlFile), `missing slide template HTML ${t.id}`);
    assert.ok(fs.existsSync(jpgFile), `missing slide template thumbnail ${t.id}`);
    assert.ok(fs.existsSync(sheetFile), `missing 5-slide contact sheet ${t.id}`);
    assert.ok(fs.statSync(sheetFile).size > 8000 && fs.statSync(sheetFile).size < 160000, `${t.id} sheet jpg size`);
    const html = fs.readFileSync(htmlFile, "utf8");
    assert.match(html.trimStart(), /^<!doctype html>/i, `${t.id} starts with doctype`);
    assert.match(html.slice(0, 240), /MIT License/i, `${t.id} carries MIT license comment`);
    for (let n = 1; n <= 5; n++) {
      assert.match(html, new RegExp(`data-slide\\s*=\\s*["']${n}["']`), `${t.id} includes slide ${n}`);
    }
    assert.match(html, /penecho-slide-palette/, `${t.id} supports live palette postMessage switching`);
    assert.match(html, /penecho-slide-go/, `${t.id} supports live slide navigation postMessage`);
    for (const p of t.palettes) {
      assert.ok(html.includes(p.id), `${t.id} defines palette ${p.id}`);
    }
    assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\/|url\(\s*["']?https?:\/\//i, `${t.id} has no external network assets`);
    assert.doesNotMatch(html, /::?(?:before|after)\s*\{[^}]*\bcontent\s*:\s*["'][^"']+["']/i, `${t.id} has no visible text in pseudo-elements`);
    assert.doesNotMatch(html.replace(/linear-gradient|-apple-system/gi, ""), FORBIDDEN_BRANDS, `${t.id} HTML has no third-party brands`);
    assert.ok(Buffer.byteLength(html) <= 68000, `${t.id} stays compact (${Buffer.byteLength(html)} bytes)`);
    assert.ok(fs.statSync(jpgFile).size > 2000 && fs.statSync(jpgFile).size < 140000, `${t.id} jpg size`);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-slidetpl-"));
  try {
    assert.equal(SLIDES.installSlideTemplateRules(dir), true);
    assert.equal(SLIDES.installSlideTemplateRules(dir), false, "second install is a cached no-op");
    const written = fs.readFileSync(path.join(dir, SLIDES.RULES_NAME), "utf8");
    assert.match(written, /# PenEcho PPT Slide Templates \(MIT License\)/);
    assert.doesNotMatch(written, FORBIDDEN_BRANDS, "slide-templates.md contains no third-party brands");
    for (const t of SLIDES.SLIDE_TEMPLATES) {
      assert.ok(written.includes(t.label), t.label);
      const cardPath = SLIDES.templateCardPath(dir, t.id);
      assert.ok(fs.existsSync(cardPath), `installed compact design card ${t.id}`);
      const card = fs.readFileSync(cardPath, "utf8");
      assert.ok(Buffer.byteLength(card, "utf8") < 4000, `${t.id} design card stays compact (${Buffer.byteLength(card, "utf8")} bytes)`);
      assert.match(card, new RegExp(`data-penecho-template="${t.id}"`));
      assert.match(card, /data-penecho-palette/);
      assert.ok(card.includes(`${t.id}-sheet.jpg`), `${t.id} card lists optional 5-slide contact sheet`);
      assert.doesNotMatch(card, FORBIDDEN_BRANDS, `${t.id} card contains no third-party brands`);
    }
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test("format.js round-trips Slides Make lines with optional color palettes and points agents to compact design cards", () => {
  const plain = F.makeLine({ kind:"slides", sub:"investor" });
  assert.equal(plain, "> Make · Slides · Investor update");
  const parsedPlain = F.makeOfBody(`Board review.\n\n${plain}`);
  assert.deepEqual(parsedPlain, { kind:"slides", sub:"investor", label:"Slides", subLabel:"Investor update" });

  const colored = F.makeLine({ kind:"slides", sub:"venture-pitch", color:"emerald-velocity" });
  assert.equal(colored, "> Make · Slides · Venture Pitch · Emerald Velocity");
  const parsedColored = F.makeOfBody(`Series A deck.\n\n${colored}`);
  assert.deepEqual(parsedColored, {
    kind:"slides",
    sub:"venture-pitch",
    label:"Slides",
    subLabel:"Venture Pitch",
    color:"emerald-velocity",
    colorLabel:"Emerald Velocity",
  });

  const say = F.makeSay(
    { kind:"slides", sub:"keynote-launch", color:"midnight-ember" },
    "/docs/files/launch-deck",
    "/docs/.penecho/ppt-slides.md"
  );
  assert.match(say, /in the keynote-launch template\. Read \/docs\/\.penecho\/ppt-slides\.md first, then write name\.slide-01\.html/);
  assert.match(say, /Midnight Ember/);
  assert.match(say, /data-penecho-template="keynote-launch" data-penecho-palette="midnight-ember"/);
  assert.match(say, /#FF5C2B/);
  assert.match(say, /\/docs\/\.penecho\/slide-templates\/keynote-launch\.md/);
  assert.doesNotMatch(say, /public\/lines\/ppt\/keynote-launch\.html/, "agent is pointed to compact design card, not 30-50KB gallery HTML");
});

test("composer + menu and Quick Start offer 13 slide styles with 4 color themes and live 5-slide Gallery", () => {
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
  plusMenu.find(i => i.label === "Slides").fn();

  assert.equal(form.querySelector(".cmp-chip").textContent, "Slides");
  assert.equal(form.querySelectorAll('.cmp-kind[data-act="make-kind"]').length, 14, "AI picks + 13 slide templates");
  assert.equal(form.querySelectorAll('[data-act="slide-preview"]').length, 13, "each slide template has a live preview trigger");
  assert.equal(form.querySelectorAll('[data-act="make-color"]').length, 0, "AI picks shows no palette bar");

  // Select Venture Pitch and switch color palette in composer
  ctx.ACT["make-kind"](form.querySelector('[data-act="make-kind"][data-sub="venture-pitch"]'));
  assert.equal(form.querySelectorAll('[data-act="make-color"]').length, 4, "4 color palettes shown for selected slide style");
  ctx.ACT["make-color"](form.querySelector('[data-act="make-color"][data-color="chalk-electric"]'));
  assert.deepEqual({ ...ctx.S.comp["line-box"].flags.make }, { kind:"slides", sub:"venture-pitch", color:"chalk-electric" });

  // Open live 5-slide Gallery
  ctx.ACT["slide-preview"](form.querySelector('[data-act="slide-preview"][data-sub="venture-pitch"]'));
  const lb = document.querySelector("#lightbox");
  assert.equal(lb.hidden, false);
  const frame = lb.querySelector(".slide-gal-frame");
  assert.match(frame.getAttribute("src"), /lines\/ppt\/venture-pitch\.html\?embed=1&slide=1&palette=chalk-electric$/);
  assert.equal(frame.getAttribute("sandbox"), "allow-scripts");
  assert.equal(lb.querySelectorAll('[data-act="slide-gal-color"]').length, 4, "gallery shows 4 color palettes");
  assert.equal(lb.querySelectorAll('[data-act="slide-gal-go"]').length, 5, "gallery shows all 5 slides");

  // Switch color & page via postMessage without reloading iframe
  Object.defineProperty(frame, "contentWindow", { value: { postMessage: (msg, origin) => posted.push({ msg, origin }) }, configurable: true });
  ctx.ACT["slide-gal-color"](lb.querySelector('[data-act="slide-gal-color"][data-color="emerald-velocity"]'));
  ctx.ACT["slide-gal-go"](lb.querySelector('[data-act="slide-gal-go"][data-slide="4"]'));
  assert.equal(lb.querySelector(".slide-gal-frame"), frame, "color and page switches preserve live iframe");
  assert.deepEqual(JSON.parse(JSON.stringify(posted[0])), { msg: { type: "penecho-slide-palette", palette: "emerald-velocity" }, origin: "*" });
  assert.deepEqual(JSON.parse(JSON.stringify(posted[1])), { msg: { type: "penecho-slide-go", slide: 4 }, origin: "*" });
  assert.equal(lb.querySelector(".sg-page-count").textContent, "4 / 5");

  // Click Use template
  ctx.ACT["slide-gal-use"]();
  assert.equal(lb.hidden, true);
  assert.deepEqual({ ...ctx.S.comp["line-box"].flags.make }, { kind: "slides", sub: "venture-pitch", color: "emerald-velocity" });
});

test("server serves all 13 /lines/ppt/*.html with same-origin framing and sandboxed inline CSP", async () => {
  const root = path.join(__dirname, "..");
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-ppt-srv-"));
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

    for (const t of SLIDES.SLIDE_TEMPLATES) {
      const res = await fetch(`${origin}/lines/ppt/${t.id}.html`);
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

test("new PPT templates still assemble into one Canvas and expose slides for Download PPT", async () => {
  const { makePicture, canvasSlides } = require("../src/server/project-lines/canvas-file.js");
  const slideHtml = (n, title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><script src="penecho-slide-charts.js"></script><style>.slide{background:#090A10;color:#F5F6FA;padding:48px}</style></head><body><div class="slide" data-penecho-slide data-penecho-template="venture-pitch" data-penecho-deck="Series A Pitch"><h1>${title}</h1><div id="c${n}" class="chart"></div></div><script>SC.bar('#c${n}',{categories:['Q1','Q2'],series:[{values:[12,24],color:'#7C5CFF'}]});</script></body></html>`;
  const first = await makePicture({ source:"files/pitch/series-a.slide-01.html", text:slideHtml(1, "Cover"), existing:null, name:"series-a", renderPage:() => null });
  const second = await makePicture({ source:"files/pitch/series-a.slide-02.html", text:slideHtml(2, "ARR Growth"), existing:JSON.stringify(first.bundle), name:"series-a", renderPage:() => null });
  const deckSlides = canvasSlides(second.bundle);
  assert.equal(deckSlides.length, 2, "both slides sit on one Canvas ready for Download PPT");
  assert.equal(second.bundle.name, "Series A Pitch");
  assert.match(deckSlides[0].html, /data-penecho-master="venture-pitch"/);
  assert.ok(deckSlides[0].html.includes("/* PenEcho slide charts"), "SC native chart library is inlined");
  assert.match(deckSlides[1].title, /^02 · /);
});
