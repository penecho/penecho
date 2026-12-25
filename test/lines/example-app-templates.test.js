require("../helpers/safety.js");
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const F = require("../../modules/projects/format.js");
const Workflows = require("../../modules/workflows/workflows.js");
const { checkPicture, validBundle } = require("../../modules/projects/canvas-file.js");
const { fill } = require("../../modules/projects/examples.js");
const { isPrototypeHtml } = require("../../modules/design/prototype-rules.js");

const ROOT = path.resolve(__dirname, "../..");
const APP_DIR = path.join(ROOT, "modules/projects/examples/app");
const CODE_DIR = path.join(APP_DIR, "code");
const DOCS_DIR = path.join(APP_DIR, "docs");

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function overlayBranches(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pulseboard-branch-"));
  for (const name of names) {
    const src = path.join(CODE_DIR, name);
    assert.ok(fs.existsSync(src), `Missing branch folder: code/${name}`);
    for (const file of fs.readdirSync(src)) {
      if (file === "_removed.txt") {
        const gone = fs.readFileSync(path.join(src, file), "utf8")
          .split("\n")
          .map(s => s.trim())
          .filter(Boolean);
        for (const item of gone) fs.rmSync(path.join(dir, item), { force: true });
        continue;
      }
      fs.copyFileSync(path.join(src, file), path.join(dir, file));
    }
  }
  return dir;
}

const SAMPLE_FILL_VALUES = {
  now: new Date(2026, 11, 11, 17, 0, 0),
  prefix: "PB",
  code: "/tmp/pulseboard-app",
  commits: {
    main: "1111111111111111111111111111111111111111",
    "fix-p95-window": "2222222222222222222222222222222222222222",
    "status-redesign": "3333333333333333333333333333333333333333",
    "alert-rules": "4444444444444444444444444444444444444444",
  },
};

function readFilled(relPath) {
  const full = path.join(DOCS_DIR, relPath);
  assert.ok(fs.existsSync(full), `Missing template file: docs/${relPath}`);
  const raw = fs.readFileSync(full, "utf8");
  const filled = fill(raw, SAMPLE_FILL_VALUES);
  assert.equal(/\{\{[^}]+\}\}/.test(filled), false, `Unresolved template placeholder in docs/${relPath}`);
  return { raw, filled };
}

test("legacy v2 Timeline app folders and files are removed", () => {
  const legacyPaths = [
    "code/dark-mode",
    "code/fix-time-labels",
    "code/homepage",
    "code/main/timeline.js",
    "docs/lines/dark-mode.md",
    "docs/lines/homepage-from-my-drawing.md",
    "docs/lines/time-labels-overlap.md",
    "docs/works/dark-mode",
    "docs/works/homepage-from-my-drawing",
    "docs/works/time-labels-overlap",
    "docs/files/dark-mode",
    "docs/files/homepage-from-my-drawing",
    "docs/files/time-labels-overlap",
  ];
  const remaining = legacyPaths.filter(rel => fs.existsSync(path.join(APP_DIR, rel)));
  assert.deepEqual(remaining, [], `Legacy v2 paths still exist: ${remaining.join(", ")}`);
});

test("main branch has 4 PulseBoard services and the intentional sparse/unsorted p95 bug", () => {
  const dir = overlayBranches(["main"]);
  try {
    for (const file of ["README.md", "index.html", "style.css", "data.js", "metrics.js", "app.js"]) {
      assert.ok(fs.existsSync(path.join(dir, file)), `Missing main/${file}`);
    }
    const data = require(path.join(dir, "data.js"));
    const names = data.SERVICES.map(s => s.name);
    assert.deepEqual(names, ["API Gateway", "Auth & SSO", "Billing Webhook", "Search Index"]);

    const metrics = require(path.join(dir, "metrics.js"));
    assert.equal(typeof metrics.computeP95, "function");
    assert.equal(metrics.computeP95([612]), 0, "main branch should exhibit the 1-sample p95=0 bug");
    assert.notEqual(metrics.computeP95([420, 88, 92, 95, 110]), 420, "main branch should exhibit the unsorted samples bug");

    execFileSync(process.execPath, ["--check", path.join(dir, "app.js")], { stdio: "pipe" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fix-p95-window branch fixes sparse & unsorted p95 and passes metrics.test.js 5/5", () => {
  const dir = overlayBranches(["main", "fix-p95-window"]);
  try {
    const out = execFileSync(process.execPath, ["metrics.test.js"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    assert.match(out, /5\/5/, `Expected 5/5 summary from metrics.test.js, got:\n${out}`);

    const { computeP95 } = require(path.join(dir, "metrics.js"));
    assert.equal(computeP95([]), 0);
    assert.equal(computeP95([612]), 612);
    const unsorted = [420, 88, 92, 95, 110];
    assert.equal(computeP95(unsorted), 420);
    assert.deepEqual(unsorted, [420, 88, 92, 95, 110], "computeP95 must not mutate input samples");
    assert.equal(computeP95([1000, 9, 24, 120]), 1000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("status-redesign branch removes app.js and implements Precision SaaS Obsidian Indigo dashboard", () => {
  const dir = overlayBranches(["main", "status-redesign"]);
  try {
    assert.equal(fs.existsSync(path.join(dir, "app.js")), false, "_removed.txt must remove app.js");
    for (const file of ["index.html", "style.css", "dashboard.js", "README.md"]) {
      assert.ok(fs.existsSync(path.join(dir, file)), `Missing status-redesign/${file}`);
    }
    const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
    const css = fs.readFileSync(path.join(dir, "style.css"), "utf8");
    assert.match(html, /data-palette="obsidian-indigo"/i);
    assert.match(html, /dashboard\.js/);
    assert.match(css, /#08090A/i);
    assert.match(css, /#5E6AD2/i);
    execFileSync(process.execPath, ["--check", path.join(dir, "dashboard.js")], { stdio: "pipe" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("alert-rules branch overlays status-redesign and passes alerts.test.js 4/4", () => {
  const dir = overlayBranches(["main", "status-redesign", "alert-rules"]);
  try {
    assert.equal(fs.existsSync(path.join(dir, "app.js")), false, "app.js must stay removed on alert-rules");
    for (const file of ["alerts.js", "alerts.test.js", "alerts-ui.js", "index.html", "style.css", "dashboard.js"]) {
      assert.ok(fs.existsSync(path.join(dir, file)), `Missing alert-rules/${file}`);
    }
    const out = execFileSync(process.execPath, ["alerts.test.js"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    assert.match(out, /4\/4/, `Expected 4/4 summary from alerts.test.js, got:\n${out}`);
    execFileSync(process.execPath, ["--check", path.join(dir, "alerts-ui.js")], { stdio: "pipe" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Task 1 (latency-p95-spike-bug) parses workflow small-bug-fix@1.0.0 with Challenger P1 catch and unreviewed Work 3", () => {
  const { filled } = readFilled("lines/latency-p95-spike-bug.md");
  const doc = F.parseLine(filled);
  assert.equal(doc.front.id, "PB-1");
  assert.equal(doc.front.status, "ready");
  assert.equal(doc.front.branch, "fix-p95-window");
  assert.equal(doc.front.base, "main");
  assert.equal(doc.front.workflow, "small-bug-fix@1.0.0");
  assert.equal(doc.front["workflow run"], "1");
  assert.equal(doc.front["workflow state"], "done");
  assert.equal(doc.front.who, "@claude");

  const asks = doc.steps.filter(s => s.kind === "ask");
  const works = doc.steps.filter(s => s.kind === "work");
  assert.equal(asks.length, 3);
  assert.equal(works.length, 3);
  assert.ok(asks[0].pictures.some(p => p.href.endsWith("files/latency-p95-spike-bug/p95-bug.png")));
  assert.deepEqual(asks[1].workflow, { run: 1, step: "review" });
  assert.deepEqual(asks[2].workflow, { run: 1, step: "fix-findings" });
  assert.equal(F.workflowOf(doc.steps, works[1])?.step, "review");
  assert.equal(F.workflowOf(doc.steps, works[2])?.step, "fix-findings");
  assert.ok(works[2].pictures.some(p => p.href.endsWith("files/latency-p95-spike-bug/p95-fixed.png")));

  const w1 = F.splitFront(readFilled("works/latency-p95-spike-bug/work-1.md").filled);
  const w2 = F.splitFront(readFilled("works/latency-p95-spike-bug/work-2.md").filled);
  const w3 = F.splitFront(readFilled("works/latency-p95-spike-bug/work-3.md").filled);
  assert.ok(w1.front.reviewed, "Work 1 must be reviewed");
  assert.ok(w2.front.reviewed, "Work 2 must be reviewed");
  assert.equal(w2.front.review, "P0=0 P1=1 P2=0 P3=0");
  assert.equal(Workflows.parseVerdictFront(w2.front.review).p1, 1);
  assert.match(w2.body, /\[P1\]/);
  assert.equal(w3.front.reviewed, undefined, "Work 3 must remain unreviewed");
});

test("Task 2 (status-dashboard-design) parses workflow ui-design@1.0.1 and Make Precision SaaS Obsidian Indigo", () => {
  const { filled } = readFilled("lines/status-dashboard-design.md");
  const doc = F.parseLine(filled);
  assert.equal(doc.front.id, "PB-2");
  assert.equal(doc.front.status, "ready");
  assert.equal(doc.front.branch, "status-redesign");
  assert.equal(doc.front.base, "main");
  assert.equal(doc.front.workflow, "ui-design@1.0.1");
  assert.equal(doc.front["workflow run"], "1");
  assert.equal(doc.front["workflow state"], "done");
  assert.equal(doc.front.who, "@codex");

  const asks = doc.steps.filter(s => s.kind === "ask");
  const works = doc.steps.filter(s => s.kind === "work");
  assert.equal(asks.length, 3);
  assert.equal(works.length, 3);
  assert.equal(asks[0].make?.kind, "ui");
  assert.equal(asks[0].make?.sub, "precision-saas");
  assert.equal(asks[0].make?.color, "obsidian-indigo");
  assert.deepEqual(asks[1].workflow, { run: 1, step: "review" });
  assert.equal(F.workflowOf(doc.steps, works[1])?.step, "review");
  assert.ok(asks[2].refers.some(r => r.label === "Work 1"), "Ask 3 must refer to Work 1");
  assert.ok(works[0].files.some(f => f.href.endsWith("files/status-dashboard-design/status-redesign.html")));
  assert.ok(works[0].pictures.some(p => p.href.endsWith("files/status-dashboard-design/status-prototype.png")));
  assert.ok(works[2].pictures.some(p => p.href.endsWith("files/status-dashboard-design/status-built.png")));

  const w1 = F.splitFront(readFilled("works/status-dashboard-design/work-1.md").filled);
  const w2 = F.splitFront(readFilled("works/status-dashboard-design/work-2.md").filled);
  const w3 = F.splitFront(readFilled("works/status-dashboard-design/work-3.md").filled);
  assert.ok(w1.front.reviewed, "Work 1 must be reviewed");
  assert.ok(w2.front.reviewed, "Work 2 must be reviewed");
  assert.equal(w2.front.review, "P0=0 P1=0 P2=1 P3=0");
  assert.match(w2.body, /1440×900|1440x900/);
  assert.match(w2.body, /375×812|375x812/);
  assert.equal(w3.front.reviewed, undefined, "Work 3 must remain unreviewed");
});

test("Task 3 (incident-alert-rules) parses workflow large-feature@1.0.0 with plan, build, and Challengers review", () => {
  const { filled } = readFilled("lines/incident-alert-rules.md");
  const doc = F.parseLine(filled);
  assert.equal(doc.front.id, "PB-3");
  assert.equal(doc.front.status, "ready");
  assert.equal(doc.front.branch, "alert-rules");
  assert.equal(doc.front.base, "status-redesign");
  assert.equal(doc.front.workflow, "large-feature@1.0.0");
  assert.equal(doc.front["workflow run"], "1");
  assert.equal(doc.front["workflow state"], "done");
  assert.equal(doc.front.who, "@claude");

  const asks = doc.steps.filter(s => s.kind === "ask");
  const works = doc.steps.filter(s => s.kind === "work");
  assert.equal(asks.length, 3);
  assert.equal(works.length, 3);
  assert.deepEqual(asks[1].workflow, { run: 1, step: "build" });
  assert.deepEqual(asks[2].workflow, { run: 1, step: "review" });
  assert.equal(F.workflowOf(doc.steps, works[1])?.step, "build");
  assert.equal(F.workflowOf(doc.steps, works[2])?.step, "review");
  assert.ok(works[0].files.some(f => f.href.endsWith("files/incident-alert-rules/alert-rules-plan.md")));
  assert.ok(works[1].pictures.some(p => p.href.endsWith("files/incident-alert-rules/alert-rules.png")));

  const w1 = F.splitFront(readFilled("works/incident-alert-rules/work-1.md").filled);
  const w2 = F.splitFront(readFilled("works/incident-alert-rules/work-2.md").filled);
  const w3 = F.splitFront(readFilled("works/incident-alert-rules/work-3.md").filled);
  assert.equal(w1.front["workflow step"], "plan");
  assert.ok(w1.front.reviewed, "Work 1 must be reviewed");
  assert.equal(w2.front.reviewed, undefined, "Work 2 must remain unreviewed");
  assert.equal(w3.front.reviewed, undefined, "Work 3 must remain unreviewed");
  assert.equal(w3.front.review, "P0=0 P1=0 P2=1 P3=0");
  assert.match(w3.body, /code-review/i);
  assert.match(w3.body, /acceptance-review/i);

  const planPath = path.join(DOCS_DIR, "files/incident-alert-rules/alert-rules-plan.md");
  assert.ok(fs.existsSync(planPath), "Missing alert-rules-plan.md");
  const planText = fs.readFileSync(planPath, "utf8");
  assert.match(planText, /Part 1/i);
  assert.match(planText, /Part 2/i);
  assert.match(planText, /Part 3/i);
  assert.match(planText, /Done when/i);
});

test("Task 4 (draw-a-clock-on-canvas) parses workflow art@1.0.0 with Fresh eye review, On the Canvas link, and unreviewed Work 3", () => {
  const line = readFilled("lines/draw-a-clock-on-canvas.md");
  const doc = F.parseLine(line.filled);
  assert.equal(doc.front.id, "PB-4");
  assert.equal(doc.front.status, "done");
  assert.equal(doc.front.branch, undefined);
  assert.equal(doc.front.code, undefined);
  assert.equal(doc.front.labels, "Design, Canvas");
  assert.equal(doc.front.workflow, "art@1.0.0");
  assert.equal(doc.front["workflow run"], "1");
  assert.equal(doc.front["workflow state"], "done");
  assert.equal(doc.front.who, "@antigravity");
  assert.match(line.filled, /^## Brief$/m);

  const asks = doc.steps.filter(s => s.kind === "ask");
  const works = doc.steps.filter(s => s.kind === "work");
  assert.equal(asks.length, 3);
  assert.equal(works.length, 3);
  assert.match(asks[0].text, /draw a clock on canvas/);
  assert.ok(works[0].pictures.some(p => p.href.endsWith("files/draw-a-clock-on-canvas/clock.png")));
  assert.ok(works[0].files.some(f => f.href.endsWith("files/draw-a-clock-on-canvas/clock.svg")));
  assert.ok(works[0].files.some(f => f.href.endsWith("files/draw-a-clock-on-canvas/clock-direction.md")));
  assert.deepEqual(asks[1].workflow, { run: 1, step: "review" });
  assert.equal(F.workflowOf(doc.steps, works[1])?.step, "review");
  assert.equal(asks[2].canvas?.path, "files/draw-a-clock-on-canvas/clock.penecho.json");
  assert.match(asks[2].text, /make the clock run/);
  assert.ok(works[2].pictures.some(p => p.href.endsWith("files/draw-a-clock-on-canvas/clock.png")));
  assert.ok(works[2].files.some(f => f.href.endsWith("files/draw-a-clock-on-canvas/clock.explorer.html")));
  assert.ok(works[2].files.some(f => f.href.endsWith("files/draw-a-clock-on-canvas/clock.svg")));
  assert.ok(works[2].files.some(f => f.href.endsWith("files/draw-a-clock-on-canvas/clock-direction.md")));

  const w1 = F.splitFront(readFilled("works/draw-a-clock-on-canvas/work-1.md").filled);
  const w2 = F.splitFront(readFilled("works/draw-a-clock-on-canvas/work-2.md").filled);
  const w3 = F.splitFront(readFilled("works/draw-a-clock-on-canvas/work-3.md").filled);
  assert.equal(w1.front["workflow id"], "art");
  assert.equal(w1.front["workflow step"], "make");
  assert.equal(w1.front["workflow run"], "1");
  assert.ok(w1.front.reviewed, "Work 1 must be reviewed");

  assert.equal(w2.front["workflow id"], "art");
  assert.equal(w2.front["workflow step"], "review");
  assert.equal(w2.front["workflow step checking"], "yes");
  assert.equal(w2.front["workflow run"], "1");
  assert.equal(w2.front.review, "P0=0 P1=0 P2=0 P3=0");
  assert.deepEqual(Workflows.parseVerdictFront(w2.front.review), { p0: 0, p1: 0, p2: 0, p3: 0, na: false, unknown: false });
  assert.ok(w2.front.reviewed, "Work 2 must be reviewed");

  assert.equal(w3.front.who, "@antigravity");
  assert.equal(w3.front.took, "5 min");
  assert.equal(w3.front.reviewed, undefined, "Work 3 must remain unreviewed");

  for (const rel of [
    "lines/draw-a-clock-on-canvas.md",
    "works/draw-a-clock-on-canvas/work-1.md",
    "works/draw-a-clock-on-canvas/work-2.md",
    "works/draw-a-clock-on-canvas/work-3.md",
  ]) {
    const raw = fs.readFileSync(path.join(DOCS_DIR, rel), "utf8");
    assert.equal(/\/Users\/|127\.0\.0\.1|pda3da779ec98|penecho-autopilot|penecho-task:\s*new/i.test(raw), false, `Sanitization failed in docs/${rel}`);
  }

  const directionPath = path.join(DOCS_DIR, "files/draw-a-clock-on-canvas/clock-direction.md");
  const svgPath = path.join(DOCS_DIR, "files/draw-a-clock-on-canvas/clock.svg");
  const explorerPath = path.join(DOCS_DIR, "files/draw-a-clock-on-canvas/clock.explorer.html");
  const pngPath = path.join(DOCS_DIR, "files/draw-a-clock-on-canvas/clock.png");
  const bundlePath = path.join(DOCS_DIR, "files/draw-a-clock-on-canvas/clock.penecho.json");

  for (const file of [directionPath, svgPath, explorerPath, pngPath, bundlePath]) {
    assert.ok(fs.existsSync(file), `Missing Task 4 asset: ${path.relative(DOCS_DIR, file)}`);
  }
  assert.match(fs.readFileSync(directionPath, "utf8"), /Warm Meridian/);
  const svgText = fs.readFileSync(svgPath, "utf8");
  assert.match(svgText, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svgText, /MERIDIAN/);

  const pngBytes = fs.readFileSync(pngPath);
  assert.equal(pngBytes.subarray(0, 4).toString("latin1"), "\x89PNG", "clock.png must be a valid PNG");

  const explorerHtml = fs.readFileSync(explorerPath, "utf8");
  assert.equal(/\bxmlns=/i.test(explorerHtml), false, "clock.explorer.html must omit inline SVG xmlns");
  const bundle = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
  assert.equal(validBundle(bundle), true, "clock.penecho.json must be a valid PenEcho Canvas bundle");
  const widgetAsset = bundle.assets.find(a => a?.kind === "widget");
  assert.ok(widgetAsset, "clock.penecho.json must contain a widget asset");
  const widget = JSON.parse(Buffer.from(widgetAsset.dataBase64, "base64").toString("utf8"));
  assert.equal(widget.html, explorerHtml, "clock.penecho.json widget HTML must match clock.explorer.html");
  assert.ok(bundle.assets.some(a => a?.kind === "preview" && typeof a.dataBase64 === "string" && a.dataBase64.length > 0), "clock.penecho.json must contain a preview asset");
});

test("prototype HTML, 4 explorers, offline-safety, and Challenger terminology invariants hold", () => {
  const protoPath = path.join(DOCS_DIR, "files/status-dashboard-design/status-redesign.html");
  assert.ok(fs.existsSync(protoPath), "Missing status-redesign.html prototype");
  const protoHtml = fs.readFileSync(protoPath, "utf8");
  assert.match(protoHtml, /^<!doctype html>\s*<html lang="en" data-penecho-prototype data-palette="obsidian-indigo">/i);
  assert.equal(isPrototypeHtml(protoHtml), true);
  assert.match(protoHtml, /Billing Webhook/);
  assert.match(protoHtml, /API Gateway/);
  assert.match(protoHtml, /Auth &amp; SSO|Auth & SSO/);
  assert.match(protoHtml, /Search Index/);

  const explorers = [
    { rel: "files/latency-p95-spike-bug/p95-fixed.explorer.html", marker: /Billing Webhook/ },
    { rel: "files/status-dashboard-design/status-built.explorer.html", marker: /Billing Webhook/ },
    { rel: "files/incident-alert-rules/alert-rules.explorer.html", marker: /Billing Webhook/ },
    { rel: "files/draw-a-clock-on-canvas/clock.explorer.html", marker: /requestAnimationFrame/ },
  ];
  for (const { rel, marker } of explorers) {
    const full = path.join(DOCS_DIR, rel);
    assert.ok(fs.existsSync(full), `Missing explorer: docs/${rel}`);
    const html = fs.readFileSync(full, "utf8");
    assert.ok(html.length < 200000, `Explorer exceeds 200,000 char limit: docs/${rel}`);
    assert.doesNotThrow(() => checkPicture(rel, html), `checkPicture rejected docs/${rel}`);
    assert.match(html, /font-size:\s*\d+(?:\.\d+)?px/i, `Explorer must set explicit px sizes on wrapper/elements: docs/${rel}`);
    assert.match(html, marker);
  }

  const allFiles = walkFiles(APP_DIR);
  const externalUrls = [];
  const legacyTerm = [];
  for (const file of allFiles) {
    const rel = path.relative(APP_DIR, file);
    const text = fs.readFileSync(file, "utf8");
    if (/second opinion/i.test(text)) legacyTerm.push(rel);
    if (file.endsWith(".html") && /https?:\/\//i.test(text)) externalUrls.push(rel);
  }
  assert.deepEqual(externalUrls, [], `HTML files must contain zero external http(s):// assets: ${externalUrls.join(", ")}`);
  assert.deepEqual(legacyTerm, [], `Use Challenger/Challengers instead of "Second opinion": ${legacyTerm.join(", ")}`);
});
