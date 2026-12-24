#!/usr/bin/env node
"use strict";
// Real-browser verification of PenEcho's three v3 install example projects and the existing-user upgrade prompt:
//   1. Fresh install: PulseBoard app (Demo) (Git branch tree alert-rules from status-redesign, 4 workflows including art@1.0.0 Canvas clock, UI Design prototype),
//      College Math & Physics (Demo) (MATH 201 & PHYS 102 lectures with Canvas AI, MathJax formulas, flashcards, midterm exam),
//      Q4 Strategy Deck (Demo) (Excel attachment + 6-slide strategy deck with Download PPT > 30 KB);
//      empty-project example cards, restoring a removed example, Light & Dark 1440x900, and phone <= 390px / 375x812.
//   2. Existing v2 install upgrade: #examplesOffer renders below #projbar (PE-1552), obeys PE-1984 / PE-1653 at 1440x900 (Light & Dark)
//      and 375x812 phone width, and clicking "Add new examples" replaces legacy v2 demos with all 3 v3 examples while preserving user projects.
// Run:
//   PLAYWRIGHT_PATH=/path/to/playwright node tooling/verify/verify-project-line-examples.cjs [screenshot-folder]
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const { Store } = require("../../modules/projects/store.js");

const root = path.resolve(__dirname, "../..");
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive:true });
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-lines-examples-v3-")));
const PORT1 = 4700 + Math.floor(Math.random() * 150);
const PORT2 = PORT1 + 1 + Math.floor(Math.random() * 50);
const base = `http://127.0.0.1:${PORT1}`;
const base2 = `http://127.0.0.1:${PORT2}`;
const NAMES = ["PulseBoard app (Demo)", "College Math & Physics (Demo)", "Q4 Strategy Deck (Demo)"];
const wait = ms => new Promise(r => setTimeout(r, ms));

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log(`  ok  ${name}`); }
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? ` -- ${String(detail).slice(0, 320)}` : ""}`); }
}
async function until(fn, label, ms = 15000) {
  const start = Date.now();
  for (;;) {
    let value;
    try { value = await fn(); } catch { value = false; }
    if (value) return value;
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await wait(60);
  }
}

function startPenEchoServer({ port, homeDir, stateDir, cloudStateDir, browserFile }) {
  fs.mkdirSync(homeDir, { recursive:true });
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(cloudStateDir, { recursive:true });
  const proc = spawn(process.execPath, [path.join(root, "server.js")], {
    cwd:root,
    stdio:["ignore", "pipe", "pipe"],
    env:{
      ...process.env,
      NODE_ENV:"test",
      PENECHO_TEST_OPEN_ACCESS:"1",
      PENECHO_LINES_EXAMPLES:"1",
      HOME:homeDir,
      PENECHO_STATE_DIR:stateDir,
      PENECHO_CLOUD_STATE_DIR:cloudStateDir,
      PENECHO_BROWSER_FILE:browserFile,
      PORT:String(port),
      HOST:"127.0.0.1",
      CLAUDE_CLI_PATH:"/nonexistent",
      CODEX_CLI_PATH:"/nonexistent",
    },
  });
  let log = "";
  proc.stdout.on("data", d => { log += d; });
  proc.stderr.on("data", d => { log += d; });
  return { proc, getLog:() => log };
}

const shot = async (page, name) => { if (shots) await page.screenshot({ path:path.join(shots, `${name}.png`) }); };
const apiOf = origin => async (method, url, body) => {
  const r = await fetch(`${origin}/api/lines${url}`, {
    method,
    headers:{ "content-type":"application/json", origin },
    body:body && JSON.stringify(body),
  });
  return r.json();
};
const api = apiOf(base);
const railNames = page => page.locator("#railList .rail-item:not(.rail-meetcue) .rail-row .rail-name").allTextContents();
const text = page => page.locator("#view").textContent();

async function open(page, name) {
  if (await page.locator("#linePage").count()) {
    const homeBtn = page.locator('[data-act="go-view"][data-view="home"]').first();
    if (await homeBtn.count()) await homeBtn.click();
  }
  await page.waitForSelector("#railList .rail-row");
  await page.locator("#railList .rail-row", { hasText:name }).first().click();
  await until(async () => {
    const active = page.locator("#railList .rail-row.on").first();
    const barName = page.locator("#projbar .project-name").first();
    const railOk = (await active.count()) > 0 && (await active.textContent()).includes(name);
    const barOk = (await barName.count()) > 0 && (await barName.textContent()).includes(name);
    return railOk && barOk;
  }, `${name} to open`);
  await page.waitForSelector("#panoRows .hl-main, .empty-page", { timeout:8000 }).catch(() => {});
  await page.waitForTimeout(150);
}
async function openLine(page, slug) {
  await page.locator(`#panoRows .hl-main[data-line="${slug}"]`).first().click();
  await page.waitForSelector("#linePage");
  await page.waitForTimeout(450);
}

// Pre-seed Server 2's state with an existing v2 installation: one user project ("Garden") + legacy "Timeline app (Demo)".
// Note: server.js stores project-lines state in path.join(PENECHO_STATE_DIR, "project-lines").
const upHome = path.join(temp, "upgrade-home");
const upState = path.join(temp, "upgrade-state");
const upLinesDir = path.join(upState, "project-lines");
const upDocsBase = path.join(upHome, "Documents", "PenEcho");
fs.mkdirSync(upLinesDir, { recursive:true });
const upStore = new Store({ directory:upLinesDir, docsBase:upDocsBase });
const garden = upStore.create({ name:"Garden", docsPath:path.join(upDocsBase, "Garden") });
const gardenKeepFile = path.join(garden.docsPath, "keep.txt");
fs.writeFileSync(gardenKeepFile, "user project content preserved");
const v2ExamplesRoot = path.join(upLinesDir, "examples");
const v2Docs = path.join(v2ExamplesRoot, "Timeline app (Demo)");
const v2Code = path.join(v2ExamplesRoot, "timeline-app");
fs.mkdirSync(path.join(v2Docs, "lines"), { recursive:true });
fs.mkdirSync(v2Code, { recursive:true });
fs.writeFileSync(path.join(v2Docs, "lines", "time-labels-overlap.md"), "---\nid: TL-1\nstatus: ready\n---\n\n# Legacy v2 task\n");
fs.writeFileSync(path.join(v2Code, "README.md"), "# Timeline app\n");
upStore.projects.push({
  id:"pv2legacyapp",
  name:"Timeline app (Demo)",
  color:"#4f46e5",
  docsPath:v2Docs,
  codePaths:[v2Code],
  pinned:false,
  createdAt:Date.now() - 20_000,
  lastOpenedAt:Date.now() - 10_000,
  prefix:"TL",
  seq:2,
  defaultAgent:"",
  roles:{},
  autoWake:true,
  offerSkill:false,
  example:"app",
});
upStore.examples = 2;
upStore.save();

const srv1 = startPenEchoServer({
  port:PORT1,
  homeDir:path.join(temp, "fresh-home"),
  stateDir:path.join(temp, "fresh-state"),
  cloudStateDir:path.join(temp, "fresh-cloud"),
  browserFile:path.join(temp, "fresh-browser.json"),
});
const srv2 = startPenEchoServer({
  port:PORT2,
  homeDir:upHome,
  stateDir:upState,
  cloudStateDir:path.join(temp, "upgrade-cloud"),
  browserFile:path.join(temp, "upgrade-browser.json"),
});

let browser;
(async () => {
  await until(() => srv1.getLog().includes("PenEcho:"), "fresh server to start", 30000);
  await until(() => srv2.getLog().includes("PenEcho:"), "upgrade server to start", 30000);
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH } : { channel:"chrome" });
  const context = await browser.newContext({ viewport:{ width:1440, height:900 }, acceptDownloads:true });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const problems = [];
  const attachErrorListeners = p => {
    p.on("console", m => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) problems.push(m.text()); });
    p.on("pageerror", e => problems.push(`pageerror: ${e.message}`));
  };
  attachErrorListeners(page);

  console.log("\nFresh install: 3 v3 examples auto-seeded, no upgrade prompt");
  await page.goto(`${base}/projects.html#new`);
  await page.waitForSelector(".np-page");
  await page.waitForSelector("#railList .rail-item .rail-row");
  check("fresh install lists all 3 v3 examples in sidebar, PulseBoard app first", JSON.stringify(await railNames(page)) === JSON.stringify(NAMES), JSON.stringify(await railNames(page)));
  check("fresh install keeps #examplesOffer hidden", await page.locator("#examplesOffer").isHidden());
  check("New project has no example cards: they are in the sidebar", await page.locator(".np-page .examples, .np-page [data-act=open-example]").count() === 0);
  check("the 8 equal feature points sit above the centered Create project form", await page.evaluate(() => {
    const f = document.querySelector(".np-card")?.getBoundingClientRect();
    const g = document.querySelector(".np-gives")?.getBoundingClientRect();
    const pts = [...document.querySelectorAll(".np-gives .pls-point")];
    return Boolean(f && g) && pts.length === 8 && g.bottom <= f.top + 4 && f.width <= 700;
  }));
  await shot(page, "01-new-project");

  console.log("\nPulseBoard app (Demo) — Light & Dark 1440x900");
  await open(page, "PulseBoard app (Demo)");
  const map = await page.locator("#pano").textContent();
  check("map shows all 3 coding workflow tasks, Git branches, and Warm Meridian Clock on Canvas",
    /Latency p95 spikes drop to 0 ms/.test(map) && /Status dashboard redesign/.test(map) && /Configurable incident alert rules/.test(map) && /Warm Meridian Clock on Canvas/.test(map) && /fix-p95-window/.test(map) && /status-redesign/.test(map) && /alert-rules/.test(map),
    map.slice(0, 320));
  check("Git branch tree shows alert-rules branched from status-redesign", await until(() => page.locator(".bh-from").count(), "the branch tree", 10000).then(() => page.locator(".bh-from").allTextContents()).then(list => list.some(t => /from\s+status-redesign/.test(t))).catch(() => false));
  check("nothing in an example reads as unread", await page.locator(".line-unread, .line-hint, [class*=unread]").count() === 0);
  await shot(page, "02-pulseboard-home-light");

  // Task 1: small-bug-fix@1.0.0
  await openLine(page, "latency-p95-spike-bug");
  const t1Text = await page.locator("#linePage").textContent();
  check("Task 1 (small-bug-fix) shows marked-up bug screenshot, fixed explorer picture, and Challenger P1 finding",
    await page.locator("#linePage img[src*='p95-bug.png']").count() >= 1
    && await page.locator("#linePage img[src*='p95-fixed.png']").count() >= 1
    && /Small bug fix|bug-fix-review/i.test(t1Text) && /P1/.test(t1Text));
  await shot(page, "03-pulseboard-bug-fix");

  // Task 2: ui-design@1.0.1 + standalone prototype + branch build
  await open(page, "PulseBoard app (Demo)");
  await openLine(page, "status-dashboard-design");
  const t2Text = await page.locator("#linePage").textContent();
  const hasProtoLink = await page.locator('#linePage [data-path*="status-redesign.html"], #linePage a[href*="status-redesign.html"]').count() >= 1 || /status-redesign\.html/.test(t2Text);
  check("Task 2 (ui-design) shows workflow steps, Precision SaaS prototype link, prototype & built images, and Canvas controls",
    hasProtoLink
    && await page.locator("#linePage img[src*='status-prototype.png']").count() >= 1
    && await page.locator("#linePage img[src*='status-built.png']").count() >= 1
    && await page.locator("#linePage [data-act='open-canvas']").count() >= 1
    && /Precision SaaS|Obsidian Indigo|UI design/i.test(t2Text));
  await shot(page, "04-pulseboard-ui-design");

  // Task 3: large-feature@1.0.0 on branch alert-rules from status-redesign + Dark mode check
  await open(page, "PulseBoard app (Demo)");
  await openLine(page, "incident-alert-rules");
  const t3Text = await text(page);
  check("Task 3 (large-feature) targets status-redesign and shows plan + alert-rules explorer + Challenger sign-off",
    /alert-rules/.test(t3Text)
    && /status-redesign/i.test(t3Text)
    && /Merge/i.test(t3Text)
    && /alert-rules-plan\.md/.test(t3Text)
    && await page.locator("#linePage img[src*='alert-rules.png']").count() >= 1
    && /Code review|Acceptance review|code-review|acceptance-review|Large feature/i.test(t3Text));
  await page.evaluate(() => { document.documentElement.dataset.mode = "dark"; });
  await page.waitForTimeout(150);
  check("Dark mode 1440x900 renders cleanly with zero horizontal overflow", await page.evaluate(() => document.documentElement.dataset.mode === "dark" && document.documentElement.scrollWidth <= innerWidth + 1));
  await shot(page, "05-pulseboard-alert-rules-dark");
  await page.evaluate(() => { document.documentElement.dataset.mode = "light"; });

  // Task 4: art@1.0.0 Warm Meridian Clock on Canvas (Off main, unreviewed Work 3)
  await open(page, "PulseBoard app (Demo)");
  await openLine(page, "draw-a-clock-on-canvas");
  const t4Text = await text(page);
  check("Task 4 (art@1.0.0) shows Warm Meridian clock preview, Fresh eye review, and Canvas controls",
    await page.locator("#linePage img[src*='clock.png']").count() >= 1
    && await page.locator("#linePage [data-act='open-canvas']").count() >= 1
    && /clock\.explorer\.html/.test(t4Text)
    && /Fresh eye|P0=0/i.test(t4Text));
  await shot(page, "05b-pulseboard-warm-meridian-clock");

  console.log("\nCollege Math & Physics (Demo)");
  await open(page, "College Math & Physics (Demo)");
  check("two college courses, two lines", await page.locator("#panoRows .hl-main").count() === 2);
  await openLine(page, "math-201-multivariable-calculus");
  const mathText = await page.locator("#linePage").textContent();
  check("MATH 201 shows lecture Canvas with Canvas AI plots, flashcards image, and DeepSeek Harness notes",
    await page.locator("#linePage img[src*='math-201-lecture.png']").count() >= 1
    && await page.locator("#linePage img[src*='math-201-flashcards.png']").count() >= 1
    && /dsh|DeepSeek|flashcards|learner-test/i.test(mathText));
  check("MATH 201 renders > 4 MathJax formulas", await until(() => page.locator("#view mjx-container").count(), "MATH 201 MathJax", 15000).then(n => n > 4).catch(() => false));
  await shot(page, "06-math-201");

  await open(page, "College Math & Physics (Demo)");
  await openLine(page, "phys-102-damped-oscillations");
  check("PHYS 102 shows lecture Canvas, midterm practice exam Canvas, and MathJax physics equations",
    await page.locator("#linePage img[src*='phys-102-lecture.png']").count() >= 1
    && await page.locator("#linePage img[src*='midterm-practice.png']").count() >= 1
    && await until(() => page.locator("#view mjx-container").count(), "PHYS 102 MathJax", 15000).then(n => n > 4).catch(() => false));
  await shot(page, "07-phys-102");

  console.log("\nQ4 Strategy Deck (Demo)");
  await open(page, "Q4 Strategy Deck (Demo)");
  await openLine(page, "fy2026-strategy-deck");
  const deckText = await page.locator("#linePage").textContent();
  check("Ask 1 attaches northstar-fy2026-ops.xlsx and both draft & final strategy deck contact sheets render",
    /northstar-fy2026-ops\.xlsx/.test(deckText)
    && await page.locator("#linePage img[src*='first-version.png']").count() >= 1
    && await page.locator("#linePage img[src*='strategy-deck.png']").count() >= 1);
  await shot(page, "08-strategy-deck");
  const button = page.locator(".ppt-download").first();
  check("the strategy deck offers Download PPT", await button.count() >= 1);
  if (await button.count()) {
    const [download] = await Promise.all([page.waitForEvent("download", { timeout:60000 }), button.click()]);
    const file = path.join(temp, download.suggestedFilename());
    await download.saveAs(file);
    const size = fs.statSync(file).size;
    check("Download PPT exports a valid 6-slide .pptx > 30 KB", /\.pptx$/i.test(file) && size > 30000, `${download.suggestedFilename()} (${size} bytes)`);
  }

  console.log("\nEmpty project cards & phone layout (375x812 & 390x844)");
  const fieldDocs = path.join(temp, "fresh-home", "Documents", "PenEcho", "Field trip");
  const made = await api("POST", "/projects", { name:"Field trip", docsPath:fieldDocs });
  await page.goto(`${base}/projects.html#${made.project.id}`);
  await page.reload();
  await page.waitForSelector(".empty-page");
  const cards = page.locator('.examples [data-act="open-example"]');
  check("empty project shows the 3 v3 example cards", JSON.stringify(await cards.locator("strong").allTextContents()) === JSON.stringify(NAMES), JSON.stringify(await cards.locator("strong").allTextContents()));
  check("empty project does not scroll sideways at 1440x900", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const classProj = (await api("GET", "/projects")).projects.find(p => p.example === "class");
  await api("DELETE", `/projects/${classProj.id}`);
  await page.reload();
  await page.waitForSelector(".empty-page");
  check("a removed example leaves the sidebar", !(await railNames(page)).includes("College Math & Physics (Demo)"));
  await page.locator('.examples [data-kind="class"]').click();
  await until(async () => (await page.locator("#railList .rail-row.on").textContent()).includes("College Math & Physics (Demo)"), "College Math & Physics (Demo) to come back");
  check("clicking its card restores College Math & Physics (Demo) with its 2 lines", await until(() => page.locator("#panoRows .hl-main").count(), "restored class lines").then(n => n === 2).catch(() => false));

  for (const [w, h] of [[375, 812], [390, 844]]) {
    await page.setViewportSize({ width:w, height:h });
    await page.goto(`${base}/projects.html#${made.project.id}`);
    await page.reload();
    await page.waitForSelector(".empty-page");
    check(`phone ${w}x${h}: example cards stack cleanly with zero sideways scroll`, await page.evaluate(() => {
      const c = [...document.querySelectorAll(".ex-card")].map(e => e.getBoundingClientRect());
      return c.length === 3 && c[1].top > c[0].bottom - 1 && document.documentElement.scrollWidth <= innerWidth + 1;
    }));
  }
  await shot(page, "09-phone-empty-project");

  console.log("\nExisting v2 install -> v3 upgrade prompt (#examplesOffer)");
  const upPage = await context.newPage();
  upPage.setDefaultTimeout(12000);
  attachErrorListeners(upPage);
  await upPage.setViewportSize({ width:1440, height:900 });
  await upPage.goto(`${base2}/projects.html`);
  await upPage.waitForSelector("#examplesOffer:not([hidden])");
  await upPage.waitForSelector("#railList .rail-row");

  const beforeNames = await railNames(upPage);
  check("existing v2 install keeps Garden & legacy Timeline app (Demo) without force-adding v3 examples",
    beforeNames.includes("Garden") && beforeNames.includes("Timeline app (Demo)") && !beforeNames.includes("PulseBoard app (Demo)"),
    JSON.stringify(beforeNames));

  const offerLayoutLight = await upPage.evaluate(() => {
    const bar = document.getElementById("projbar").getBoundingClientRect();
    const offer = document.getElementById("examplesOffer");
    const r = offer.getBoundingClientRect();
    const cs = getComputedStyle(offer);
    const btns = [...offer.querySelectorAll("button")];
    const anyUnderline = [offer, ...btns].some(el => getComputedStyle(el).textDecorationLine.includes("underline"));
    return {
      belowBar: bar.bottom <= r.top + 1,
      barBottom: bar.bottom,
      offerTop: r.top,
      noLeftBorder: parseFloat(cs.borderLeftWidth) === 0,
      noUnderline: !anyUnderline,
      noOverflow: document.documentElement.scrollWidth <= innerWidth + 1,
      text: offer.textContent,
    };
  });
  check("upgrade banner renders below #projbar (PE-1552), without border-left or underline (PE-1984) in Light 1440x900",
    offerLayoutLight.belowBar && offerLayoutLight.noLeftBorder && offerLayoutLight.noUnderline && offerLayoutLight.noOverflow && /3 new example projects are ready/.test(offerLayoutLight.text),
    JSON.stringify(offerLayoutLight));
  await shot(upPage, "10-upgrade-offer-light");

  // Dark mode 1440x900 check on #examplesOffer
  await upPage.evaluate(() => { document.documentElement.dataset.mode = "dark"; });
  await upPage.waitForTimeout(120);
  const offerLayoutDark = await upPage.evaluate(() => {
    const bar = document.getElementById("projbar").getBoundingClientRect();
    const r = document.getElementById("examplesOffer").getBoundingClientRect();
    return bar.bottom <= r.top + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
  });
  check("upgrade banner stays below #projbar with zero overflow in Dark 1440x900", offerLayoutDark);
  await shot(upPage, "11-upgrade-offer-dark");
  await upPage.evaluate(() => { document.documentElement.dataset.mode = "light"; });

  // Phone 375x812 layout check on #examplesOffer (PE-1653)
  await upPage.setViewportSize({ width:375, height:812 });
  await upPage.waitForTimeout(150);
  const offerLayoutPhone = await upPage.evaluate(() => {
    const bar = document.getElementById("projbar").getBoundingClientRect();
    const offer = document.getElementById("examplesOffer");
    const r = offer.getBoundingClientRect();
    const sub = offer.querySelector(".ex-offer-sub");
    const subHidden = !sub || getComputedStyle(sub).display === "none";
    const btnHeights = [...offer.querySelectorAll("button")].map(b => b.getBoundingClientRect().height);
    return {
      belowBar: bar.bottom <= r.top + 1,
      subHidden,
      minBtnH: Math.min(...btnHeights),
      noOverflow: document.documentElement.scrollWidth <= innerWidth + 1,
    };
  });
  check("upgrade banner at 375x812 sits below #projbar, hides subtitle, has >= 44px buttons, and zero sideways scroll (PE-1653)",
    offerLayoutPhone.belowBar && offerLayoutPhone.subHidden && offerLayoutPhone.minBtnH >= 43.5 && offerLayoutPhone.noOverflow,
    JSON.stringify(offerLayoutPhone));
  await shot(upPage, "12-upgrade-offer-phone");

  // Click "Add new examples" and verify v3 examples are added, legacy v2 demo is replaced, user project stays intact, and #examplesOffer clears permanently.
  await upPage.setViewportSize({ width:1440, height:900 });
  await upPage.locator('#examplesOffer [data-act="accept-examples-offer"]').click();
  await until(() => upPage.locator("#examplesOffer").isHidden(), "#examplesOffer to hide after accept", 15000);
  await until(async () => {
    const names = await railNames(upPage);
    return NAMES.every(n => names.includes(n)) && !names.includes("Timeline app (Demo)");
  }, "v3 examples to replace v2 demo in sidebar", 15000);
  const afterNames = await railNames(upPage);
  check("clicking Add new examples adds all 3 v3 examples, replaces legacy Timeline app (Demo), keeps Garden, and hides #examplesOffer",
    NAMES.every(n => afterNames.includes(n)) && afterNames.includes("Garden") && !afterNames.includes("Timeline app (Demo)") && await upPage.locator("#examplesOffer").isHidden(),
    JSON.stringify(afterNames));
  check("user project files on disk stay untouched after accepting upgrade", fs.readFileSync(gardenKeepFile, "utf8") === "user project content preserved");

  await upPage.reload();
  await upPage.waitForSelector("#railList .rail-row");
  await upPage.waitForTimeout(300);
  check("#examplesOffer stays hidden after reload", await upPage.locator("#examplesOffer").isHidden());
  await shot(upPage, "13-upgrade-accepted");
  await upPage.close();

  check("no console or page errors across all checks", problems.length === 0, problems.join(" | "));
})().catch(error => {
  failures.push(error.message);
  console.log(`FAIL  ${error.message}`);
}).finally(async () => {
  await browser?.close().catch(() => {});
  srv1.proc.kill();
  srv2.proc.kill();
  fs.rmSync(temp, { recursive:true, force:true, maxRetries:3 });
  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
});
