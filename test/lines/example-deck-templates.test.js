"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const slides = require("../../modules/design/slides.js");
const F = require("../../modules/projects/format.js");
const examples = require("../../modules/projects/examples.js");
const Workflows = require("../../modules/workflows/workflows.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");
const { checkPicture } = require("../../modules/projects/canvas-file.js");

const DECK_DOCS = path.resolve(__dirname, "../../modules/projects/examples/deck/docs");
const SLIDE_DIR = path.join(DECK_DOCS, "files/fy2026-strategy-deck");
const LINE_FILE = path.join(DECK_DOCS, "lines/fy2026-strategy-deck.md");
const WORKS_DIR = path.join(DECK_DOCS, "works/fy2026-strategy-deck");

const EXPECTED_DECK_TITLE = "Northstar FY26 Review & FY27 Plan";
const EXPECTED_TITLES = [
  "Northstar FY26 Operating Review & FY27 Plan",
  "Ending ARR rose 39% to $58.4M as operating margin reached +8.2%",
  "Enterprise grew fastest at +50% to reach 48.8% of Q4 ending ARR",
  "Add-on modules drive $27.0M ARR while cutting ticket load 47.8%",
  "SCQA synthesis: shift FY27 investment toward Enterprise and AI attach",
  "Three FY27 execution horizons add $18.0M ARR on $5.4M investment",
];

function decodeEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function readSlide(n) {
  const num = String(n).padStart(2, "0");
  return fs.readFileSync(path.join(SLIDE_DIR, `strategy-deck.slide-${num}.html`), "utf8");
}

function extractChartCalls(html) {
  const calls = [];
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const clone = v => JSON.parse(JSON.stringify(v));
  const SC = {
    bar: (target, opts) => calls.push({ kind: "bar", target: String(target), opts: clone(opts) }),
    line: (target, opts) => calls.push({ kind: "line", target: String(target), opts: clone(opts) }),
    donut: (target, opts) => calls.push({ kind: "donut", target: String(target), opts: clone(opts) }),
  };
  for (const code of scripts) {
    vm.runInNewContext(code, { SC });
  }
  return calls;
}

function sum(nums) {
  return Math.round(nums.reduce((a, b) => a + b, 0) * 1000) / 1000;
}

test("legacy v2 sales review deck files are removed", () => {
  assert.equal(fs.existsSync(path.join(DECK_DOCS, "lines/q3-sales-review-deck.md")), false, "legacy line removed");
  assert.equal(fs.existsSync(path.join(DECK_DOCS, "works/q3-sales-review-deck")), false, "legacy works folder removed");
  assert.equal(fs.existsSync(path.join(DECK_DOCS, "files/q3-sales-review-deck")), false, "legacy files folder removed");

  const lineEntries = fs.readdirSync(path.join(DECK_DOCS, "lines")).filter(n => n.endsWith(".md"));
  assert.deepEqual(lineEntries, ["fy2026-strategy-deck.md"]);
  const workDirs = fs.readdirSync(path.join(DECK_DOCS, "works"));
  assert.deepEqual(workDirs, ["fy2026-strategy-deck"]);
});

test("all 6 strategy slides expand cleanly via expandSlide with valid template, titles, and SC targets", () => {
  const expectedBodyClasses = [
    /\bclass="slide cover"/,
    /\bclass="body two-charts"/,
    /\bclass="body two-charts"/,
    /\bclass="body split"/,
    /\bclass="body narrative"/,
    /\bclass="body roadmap"/,
  ];

  for (let i = 1; i <= 6; i++) {
    const num = String(i).padStart(2, "0");
    const rel = `files/fy2026-strategy-deck/strategy-deck.slide-${num}.html`;
    const file = path.join(DECK_DOCS, rel);
    assert.equal(fs.existsSync(file), true, `${rel} exists`);

    const raw = fs.readFileSync(file, "utf8");
    assert.match(raw, /\bdata-penecho-slide\b/, `${rel} carries data-penecho-slide`);
    assert.equal(slides.slideTemplate(raw), "executive-strategy", `${rel} uses executive-strategy template`);
    assert.equal(slides.slidePalette(raw), "boardroom-indigo", `${rel} uses boardroom-indigo palette`);
    assert.match(raw, new RegExp(`data-penecho-deck="${EXPECTED_DECK_TITLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`), `${rel} sets deck title`);
    assert.match(raw, /<script\s+src="penecho-slide-charts\.js"><\/script>/, `${rel} references penecho-slide-charts.js`);
    assert.match(raw, expectedBodyClasses[i - 1], `${rel} uses expected layout class`);
    assert.doesNotMatch(raw, /https?:\/\//i, `${rel} has zero external URLs`);
    assert.doesNotMatch(raw, /::?(?:before|after)\b/i, `${rel} has zero pseudo-elements`);
    assert.doesNotMatch(raw, /\b(?:pfizer|sanofi|brightline)\b/i, `${rel} contains zero third-party/legacy brands`);

    const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(raw);
    assert.ok(h1Match, `${rel} has an <h1>`);
    const title = decodeEntities(h1Match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
    assert.equal(title, EXPECTED_TITLES[i - 1], `${rel} matches exact planned title`);
    assert.ok(title.length <= 72, `${rel} title "${title}" (${title.length} chars) <= 72 chars`);

    const expanded = slides.expandSlide(raw);
    assert.ok(expanded.length < 200000, `${rel} expanded size (${expanded.length}) < 200,000 chars`);
    assert.match(expanded, /data-penecho-master="executive-strategy" data-penecho-palette="boardroom-indigo"/, `${rel} master CSS inlined`);
    assert.ok(expanded.includes("/* PenEcho slide charts"), `${rel} chart library inlined`);
    assert.doesNotMatch(expanded, /src=["']?penecho-slide-charts\.js/, `${rel} placeholder script removed`);
    assert.equal(slides.expandSlide(expanded), expanded, `${rel} expandSlide is idempotent`);
    assert.doesNotThrow(() => checkPicture(rel, raw), `${rel} passes canvas-file checkPicture`);

    const chartCalls = extractChartCalls(raw);
    for (const call of chartCalls) {
      assert.match(call.target, /^#[a-z0-9_-]+$/i, `${rel} SC.${call.kind} uses valid CSS id target`);
      const id = call.target.slice(1);
      assert.match(
        raw,
        new RegExp(`<div\\b[^>]*\\bid="${id}"[^>]*\\bclass="[^"]*\\bchart\\b[^"]*"|<div\\b[^>]*\\bclass="[^"]*\\bchart\\b[^"]*"[^>]*\\bid="${id}"`, "i"),
        `${rel} has .chart container for ${call.target}`
      );
    }
  }
});

test("all 6 slides tie out 100% to the 4-sheet Northstar Cloud Excel data contract", () => {
  const s1 = readSlide(1);
  assert.match(s1, /\$58\.4M/);
  assert.match(s1, /\+39\.0%/);
  assert.match(s1, /\+8\.2%/);
  assert.match(s1, /\+12\.7\s*pts/);
  assert.match(s1, /\$76\.4M/);

  // Slide 2: Sheet 1 ARR & P&L
  const s2Calls = extractChartCalls(readSlide(2));
  assert.equal(s2Calls.length, 2, "slide 2 has 2 SC charts");
  const arrBar = s2Calls.find(c => c.kind === "bar" && c.target === "#c1");
  const marginLine = s2Calls.find(c => c.kind === "line" && c.target === "#c2");
  assert.ok(arrBar, "slide 2 #c1 is SC.bar");
  assert.ok(marginLine, "slide 2 #c2 is SC.line");
  assert.deepEqual(arrBar.opts.categories, ["Q1 FY26", "Q2 FY26", "Q3 FY26", "Q4 FY26"]);
  assert.deepEqual(arrBar.opts.series[0].values, [42.0, 46.5, 51.8, 58.4]);
  const q1Arr = arrBar.opts.series[0].values[0];
  const q4Arr = arrBar.opts.series[0].values[3];
  assert.equal(q1Arr, 42.0);
  assert.equal(q4Arr, 58.4);
  assert.equal(Number((((q4Arr - q1Arr) / q1Arr) * 100).toFixed(1)), 39.0);

  const opSeries = marginLine.opts.series.find(s => /operating/i.test(s.name));
  const gmSeries = marginLine.opts.series.find(s => /gross/i.test(s.name));
  assert.ok(opSeries && gmSeries, "slide 2 line chart plots operating margin and gross margin");
  assert.deepEqual(opSeries.values, [-4.5, -0.8, 4.1, 8.2]);
  assert.deepEqual(gmSeries.values, [74.2, 75.1, 76.0, 76.8]);
  assert.equal(Number((opSeries.values[3] - opSeries.values[0]).toFixed(1)), 12.7);
  assert.equal(Number((sum(gmSeries.values) / 4).toFixed(1)), 75.5);
  assert.equal(Number((sum(opSeries.values) / 4).toFixed(1)), 1.8);

  // Slide 3: Sheet 2 Segments (ranked by growth, Enterprise highlighted)
  const s3 = readSlide(3);
  const s3Calls = extractChartCalls(s3);
  assert.equal(s3Calls.length, 2, "slide 3 has 2 SC charts");
  const segGrowth = s3Calls.find(c => c.kind === "bar" && c.target === "#c1");
  const segTarget = s3Calls.find(c => c.kind === "bar" && c.target === "#c2");
  assert.ok(segGrowth && segTarget, "slide 3 has growth bar and Q4 vs FY27 target bar");
  assert.deepEqual(segGrowth.opts.categories, ["Enterprise", "Mid-Market", "SMB"]);
  assert.deepEqual(segGrowth.opts.series[0].values, [50.0, 40.0, 17.0]);
  assert.equal(segGrowth.opts.highlight?.index, 0, "Enterprise is highlighted on Slide 3 growth chart");

  assert.deepEqual(segTarget.opts.categories, ["Enterprise", "Mid-Market", "SMB"]);
  const segQ4 = segTarget.opts.series[0].values;
  const segFy27 = segTarget.opts.series[1].values;
  assert.deepEqual(segQ4, [28.5, 18.2, 11.7]);
  assert.deepEqual(segFy27, [39.0, 24.2, 13.2]);
  assert.equal(sum(segQ4), 58.4, "28.5 + 18.2 + 11.7 = 58.4");
  const fy27Arr = sum(segFy27);
  assert.equal(fy27Arr, 76.4, "39.0 + 24.2 + 13.2 = 76.4");
  assert.equal(Number((fy27Arr - q4Arr).toFixed(1)), 18.0, "42.0 -> 58.4 -> 76.4 (+18.0M)");

  // Q1 segment tie-out & CAC payback on Slide 3
  const segQ1 = [19.0, 13.0, 10.0];
  assert.equal(sum(segQ1), 42.0, "19.0 + 13.0 + 10.0 = 42.0");
  for (const token of ["$19.0M", "$13.0M", "$10.0M", "$42.0M", "48.8%", "31.2%", "20.0%", "14 mo", "11 mo", "8 mo"]) {
    assert.ok(s3.includes(token), `slide 3 includes ${token}`);
  }

  // Slide 4: Sheet 3 Product & Reliability
  const s4 = readSlide(4);
  const s4Calls = extractChartCalls(s4);
  assert.equal(s4Calls.length, 1, "slide 4 has 1 SC chart");
  const modDonut = s4Calls[0];
  assert.equal(modDonut.kind, "donut");
  assert.equal(modDonut.target, "#c1");
  const modValues = modDonut.opts.items.map(it => it.value);
  assert.deepEqual(modValues, [31.4, 14.6, 7.6, 4.8]);
  assert.equal(sum(modValues), 58.4, "31.4 + 14.6 + 7.6 + 4.8 = 58.4");
  assert.equal(sum(modValues.slice(1)), 27.0, "add-on modules total $27.0M");
  assert.match(modDonut.opts.center, /\$58\.4M/);
  assert.equal((s4.match(/class="spec"/g) || []).length, 3, "slide 4 has 3 .spec cards");
  for (const token of ["64%", "9.6", "18.4", "47.8%", "121%", "38%", "29%"]) {
    assert.ok(s4.includes(token), `slide 4 includes ${token}`);
  }

  // Slide 5: SCQA narrative synthesis
  const s5 = readSlide(5);
  assert.match(s5, /class="manifesto"/);
  assert.equal((s5.match(/class="pillar"/g) || []).length, 3, "slide 5 has 3 .pillar cards");
  for (const token of ["Situation &amp; Complication", "Strategic Choice", "Unit Economics Guardrail", "14 mo"]) {
    assert.ok(s5.includes(token), `slide 5 includes ${token}`);
  }

  // Slide 6: Sheet 4 FY27 Levers roadmap
  const s6 = readSlide(6);
  assert.equal((s6.match(/class="phase"/g) || []).length, 3, "slide 6 has 3 .phase columns");
  const leverAdds = [7.5, 6.5, 4.0];
  const leverSpend = [2.4, 1.8, 1.2];
  assert.equal(sum(leverAdds), 18.0, "7.5 + 6.5 + 4.0 = 18.0");
  assert.equal(sum(leverSpend), 5.4, "2.4 + 1.8 + 1.2 = 5.4");
  assert.equal(Number((q4Arr + sum(leverAdds)).toFixed(1)), fy27Arr, "58.4 + 18.0 = 76.4");
  for (const token of [
    "H1 (Q1–Q2)", "Enterprise multi-region &amp; SSO pack", "$2.4M", "+$7.5M", "SOC2 Type II + EU residency GA",
    "H2 (Q2–Q3)", "AI Triage bundle in Mid-Market", "$1.8M", "+$6.5M", "55% attach on renewals",
    "H3 (Q3–Q4)", "Self-serve workflow templates", "$1.2M", "+$4.0M", "Cut onboarding from 14d to 3d",
    "$5.4M", "$18.0M", "$76.4M",
  ]) {
    assert.ok(s6.includes(token), `slide 6 includes ${token}`);
  }
});

test("Task record and Work records parse cleanly with slides@1.0.0 workflow, Make directive, and Challengers", () => {
  const fillValues = { now: new Date(2026, 11, 12, 16, 0), prefix: "NS", code: null, commits: null };
  const rawLine = fs.readFileSync(LINE_FILE, "utf8");
  const filledLine = examples.fill(rawLine, fillValues);
  const doc = F.parseLine(filledLine);

  assert.equal(doc.isLine, true);
  assert.equal(doc.front.id, "NS-1");
  assert.equal(doc.front.status, "done");
  assert.equal(doc.front.workflow, "slides@1.0.0");
  assert.equal(doc.front["workflow run"], "1");
  assert.equal(doc.front["workflow state"], "done");
  assert.equal(doc.front.who, "@penecho");

  assert.equal(doc.asks.length, 3, "Task has 3 Asks");
  const [ask1, ask2, ask3] = doc.asks;
  assert.deepEqual(ask1.make, {
    kind: "slides",
    sub: "executive-strategy",
    label: "Slides",
    subLabel: "Executive Strategy",
    color: "boardroom-indigo",
    colorLabel: "Boardroom Indigo",
  });
  assert.ok(
    ask1.files.some(f => f.name === "northstar-fy2026-ops.xlsx" && f.href === "../files/fy2026-strategy-deck/northstar-fy2026-ops.xlsx"),
    "Ask 1 attaches northstar-fy2026-ops.xlsx"
  );
  assert.equal(ask2.via, "Workflow");
  assert.deepEqual(ask2.workflow, { run: 1, step: "review" });
  assert.equal(ask3.via, "Workflow");
  assert.deepEqual(ask3.workflow, { run: 1, step: "fix-findings" });

  const works = doc.steps.filter(s => s.kind === "work");
  assert.equal(works.length, 3, "Task has 3 Works");
  const [w1, w2, w3] = works;
  assert.equal(w1.who, "penecho");
  assert.equal(w1.took, "6 min");
  assert.ok(w1.pictures.some(p => p.href === "../files/fy2026-strategy-deck/first-version.png"), "Work 1 links first-version.png");
  assert.equal(w2.who, "claude");
  assert.equal(w2.took, "4 min");
  assert.equal(w3.who, "penecho");
  assert.equal(w3.took, "5 min");
  assert.ok(w3.pictures.some(p => p.href === "../files/fy2026-strategy-deck/strategy-deck.png"), "Work 3 links strategy-deck.png");
  assert.match(w3.body, /Download PPT/i);
  assert.match(w3.body, /6 slides/i);
  assert.match(w3.body, /editable native charts/i);

  const workDetails = new Map();
  for (const n of [1, 2, 3]) {
    const rawWork = fs.readFileSync(path.join(WORKS_DIR, `work-${n}.md`), "utf8");
    assert.doesNotMatch(rawWork, /second opinion/i, `work-${n}.md uses Challenger, never Second opinion`);
    const filledWork = examples.fill(rawWork, fillValues);
    const { front, body } = F.splitFront(filledWork);
    const resultText = F.resultOf(F.sectionText(filledWork, "Result")).text;
    workDetails.set(`work-${n}`, { front, body, resultText });
  }
  assert.doesNotMatch(rawLine, /second opinion/i, "line uses Challenger, never Second opinion");

  const d1 = workDetails.get("work-1");
  assert.equal(d1.front.who, "@penecho");
  assert.equal(d1.front.took, "6 min");
  assert.ok(d1.front.reviewed, "Work 1 has reviewed timestamp");
  assert.equal(d1.front["workflow step"], "build");

  const d2 = workDetails.get("work-2");
  assert.equal(d2.front.who, "@claude");
  assert.equal(d2.front.took, "4 min");
  assert.ok(d2.front.reviewed, "Work 2 has reviewed timestamp");
  assert.equal(d2.front.review, "P0=0 P1=1 P2=0 P3=0");
  assert.deepEqual(Workflows.parseVerdictFront(d2.front.review), { p0: 0, p1: 1, p2: 0, p3: 0, na: false, unknown: false });
  assert.deepEqual(Workflows.reviewVerdictOf(d2.resultText), { p0: 0, p1: 1, p2: 0, p3: 0, na: false, unknown: false });
  assert.match(d2.resultText, /story-check/i);
  assert.match(d2.resultText, /numbers-tie-out/i);
  assert.match(d2.resultText, /Challenger/i);

  const d3 = workDetails.get("work-3");
  assert.equal(d3.front.who, "@penecho");
  assert.equal(d3.front.took, "5 min");
  assert.equal("reviewed" in d3.front, false, "Work 3 stays unreviewed so Task remains on Home");
  assert.equal(d3.front["workflow step"], "fix-findings");
  assert.equal(d3.front["workflow final"], "done");
  assert.match(d3.resultText, /Download PPT/i);
  assert.match(d3.resultText, /editable native charts/i);

  // Reconstruct workflow run state via WorkflowRun.stateOf
  const slidesWfText = require("../helpers/source.js").source("modules/workflows/library/slides/workflow.md");
  const parsedWf = Workflows.parse(slidesWfText);
  assert.equal(parsedWf.ok, true);
  const wfState = WorkflowRun.stateOf(doc, {
    workflows: { get: id => (id === "slides" ? { id: "slides", workflow: parsedWf.workflow } : null) },
    readDetail: step => workDetails.get(step.id) || null,
  });
  assert.ok(wfState, "WorkflowRun.stateOf reconstructs slides@1.0.0 run");
  assert.equal(wfState.state, "done");
  assert.deepEqual(wfState.steps.map(s => [s.id, s.workId, s.state]), [
    ["build", "work-1", "done"],
    ["review", "work-2", "done"],
    ["fix-findings", "work-3", "done"],
  ]);
  assert.deepEqual(wfState.steps[1].review?.verdict, { p0: 0, p1: 1, p2: 0, p3: 0 });
});
