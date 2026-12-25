require("../helpers/safety.js");
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const { createProjectLines } = require("../../modules/lines/http.js");
const { createAgents } = require("../../modules/agents/agents.js");
const F = require("../../modules/projects/format.js");

const readClient = name => require("../helpers/source.js").page(name);

function makeStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: k => { store.delete(String(k)); },
  };
}

function startIsolatedServer(t, stateDir) {
  const lines = createProjectLines({
    directory: stateDir,
    agents: createAgents({ env: { PATH: "" } }),
    serviceOptions: { autoWatch: false },
    authorizeRead: () => null,
    authorizeWrite: () => null,
    isThisComputer: () => true,
    readJson: req => new Promise((resolve, reject) => {
      let s = "";
      req.on("data", d => { s += d; }).on("end", () => {
        try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
      });
    }),
    send: (res, code, data) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    },
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const handled = await lines.handle(req, res, url);
      if (!handled && !res.writableEnded) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "not found" }));
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(err?.message || err) }));
      }
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const closeAll = () => new Promise(done => {
        lines.close();
        server.close(() => done());
      });
      t.after(closeAll);
      resolve({ lines, service: lines.service, server, baseUrl, closeAll });
    });
  });
}

async function httpJson(baseUrl, method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function writeReviewedTask(docsPath, { slug, title, workflowId, reviewAt, fixAt = null, model, findings, p0 = 0, p1 = 0, p2 = 0, p3 = 0 }) {
  const workDir = path.join(docsPath, "works", slug);
  fs.mkdirSync(workDir, { recursive: true });
  const reviewIso = new Date(reviewAt).toISOString();
  const buildIso = new Date(reviewAt - 120_000).toISOString();

  const buildMd = [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 1",
    "who: @claude",
    `started at: ${buildIso}`,
    `ended at: ${buildIso}`,
    "resolved model: claude-opus-4-6",
    `workflow marker: <!-- penecho: workflow="${workflowId}" -->`,
    "workflow run: 1",
    "workflow step: build",
    "---",
    "",
    `# Work 1: ${title}`,
    "",
    "Implemented the requested change.",
  ].join("\n");
  fs.writeFileSync(path.join(workDir, "work-1.md"), buildMd);

  const reviewMd = [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 2",
    "who: @codex",
    `started at: ${reviewIso}`,
    `ended at: ${reviewIso}`,
    `resolved model: ${model}`,
    `workflow marker: <!-- penecho: workflow="${workflowId}" -->`,
    "workflow run: 1",
    "workflow step: review",
    `review: P0=${p0} P1=${p1} P2=${p2} P3=${p3}`,
    "---",
    "",
    `# Work 2: Review ${title}`,
    "",
    "## Result",
    "",
    ...findings,
    "",
    `Review: P0=${p0} P1=${p1} P2=${p2} P3=${p3}`,
  ].join("\n");
  fs.writeFileSync(path.join(workDir, "work-2.md"), reviewMd);

  const ask = F.askStep({ words: title, via: F.WORKFLOW_VIA });
  const w1 = F.workStep({ kind: "work", who: "claude", done: true, took: "1m" });
  F.closeStep(w1, { slug, took: "1m", summary: "Built change", hasDetail: true });
  w1.id = "work-1";
  const w2 = F.workStep({ kind: "work", who: "codex", done: true, took: "1m" });
  F.closeStep(w2, { slug, took: "1m", summary: "Review finished", hasDetail: true });
  w2.id = "work-2";
  const steps = [ask, w1, w2];

  if (fixAt) {
    const fixIso = new Date(fixAt).toISOString();
    const fixMd = [
      "---",
      `line: ../../lines/${slug}.md`,
      "step: Work 3",
      "who: @claude",
      `started at: ${fixIso}`,
      `ended at: ${fixIso}`,
      "resolved model: claude-opus-4-6",
      `workflow marker: <!-- penecho: workflow="${workflowId}" -->`,
      "workflow run: 1",
      "workflow step: fix-findings",
      "---",
      "",
      `# Work 3: Fix ${title}`,
      "",
      "Fixed all P0/P1 findings.",
    ].join("\n");
    fs.writeFileSync(path.join(workDir, "work-3.md"), fixMd);
    const w3 = F.workStep({ kind: "work", who: "claude", done: true, took: "1m" });
    F.closeStep(w3, { slug, took: "1m", summary: "Fixed findings", hasDetail: true });
    w3.id = "work-3";
    steps.push(w3);
  }

  const lineMd = F.setFront(
    F.initialLine({ title, id: `E2E-${slug}`, status: "done", who: "claude", steps }),
    { workflow: workflowId, "workflow run": "1", "workflow state": "done" }
  );
  fs.mkdirSync(path.join(docsPath, "lines"), { recursive: true });
  fs.writeFileSync(path.join(docsPath, "lines", `${slug}.md`), lineMd);
}

function writePlainTask(docsPath, { slug, title, updatedAtMs, status = "done", workRuns = null }) {
  const ask = F.askStep({ words: title });
  const steps = [ask];
  if (Array.isArray(workRuns) && workRuns.length) {
    const workDir = path.join(docsPath, "works", slug);
    fs.mkdirSync(workDir, { recursive: true });
    workRuns.forEach((run, idx) => {
      const n = idx + 1;
      const iso = new Date(run.at).toISOString();
      const startIso = new Date(run.at - 60_000).toISOString();
      const md = [
        "---",
        `line: ../../lines/${slug}.md`,
        `step: Work ${n}`,
        `who: @${run.agent || "claude"}`,
        `started at: ${startIso}`,
        `ended at: ${iso}`,
        `resolved model: ${run.model}`,
        `effort: ${run.effort || "high"}`,
        ...(run.rating ? [`rating: ${run.rating}`] : []),
        ...(run.userScore != null ? [`user score: ${run.userScore}`] : []),
        `orch score: ${run.score}`,
        `orch kind: ${run.kind}`,
        `orch verdict: ${run.verdict || "ready"}`,
        "orch scope: standard",
        "---",
        "",
        `# Work ${n}: ${title}`,
        "",
        "Completed work.",
      ].join("\n");
      fs.writeFileSync(path.join(workDir, `work-${n}.md`), md);
      const wStep = F.workStep({ kind: "work", who: run.agent || "claude", done: true, took: "1m" });
      F.closeStep(wStep, { slug, took: "1m", summary: "Completed", hasDetail: true });
      wStep.id = `work-${n}`;
      steps.push(wStep);
    });
  }
  const lineMd = F.initialLine({ title, id: `E2E-${slug}`, status, who: "claude", steps });
  const filePath = path.join(docsPath, "lines", `${slug}.md`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, lineMd);
  const tSec = updatedAtMs / 1000;
  fs.utimesSync(filePath, tSec, tSec);
}

function createClientHarness({ projectData, baseUrl, lang = "en" }) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="app"><div id="view"></div></div></body></html>');
  const storage = makeStorage({ "penecho-language": lang });
  const choices = {};
  const ctx = {
    window,
    document,
    console,
    Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, Intl, Error, Date, URL, URLSearchParams, encodeURIComponent, decodeURIComponent,
    CSS: { escape: s => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    MutationObserver: class { observe() {} disconnect() {} },
    HOSTED: false,
    EMBED: null,
    ACT: {},
    SEND: {},
    Pano: { mount() {}, update() {} },
    AGENTS: {},
    localStorage: storage,
    sessionStorage: makeStorage(),
    location: { hash: "", assign() {} },
    history: { state: null, replaceState() {} },
    navigator: { platform: "MacIntel", userAgent: "" },
    addEventListener() {},
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame() {},
    $: (s, r = document) => r.querySelector(s),
    $$: (s, r = document) => [...r.querySelectorAll(s)],
    esc: v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    ic: (name = "", size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    FILE_ICON: name => /\.(png|jpe?g|gif|webp|svg|heic)$/i.test(name) ? "image" : /\.(pptx?|key)$/i.test(name) ? "slides" : /\.(md|txt|docx?|pdf)$/i.test(name) ? "doc" : "file",
    av: id => `<span class="av">${id}</span>`,
    LINE_STATUS: require("../../packages/shared/line-status.js"),
    WORK_PRICING: require("../../packages/shared/work-pricing.js"),
    WORK_TIMES: require("../../packages/shared/work-times.js"),
    homeChoice: q => choices[q?.id || "_"] || {},
    setHomeChoice: (q, patch) => { const id = q?.id || "_"; choices[id] = { ...(choices[id] || {}), ...patch }; },
    viewHere: () => true,
    topicsGrew: () => false,
    lnMark: kind => `<span class="ln-gl is-${kind}"></span>`,
    plainOut: v => String(v || ""),
    stopWords: s => s.text || "",
    shortWhen: () => "10:30",
    unsentSendHTML: () => "",
    fvBackTo() {},
    fvPendingTry() {},
    refreshAfterChange() {},
    renderRail() {},
    railSettingsHTML: () => "",
    toast() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const file of ["state.js", "stats.js", "desk.js", "pages.js", "i18n.js"]) {
    vm.runInContext(readClient(file), ctx, { filename: file });
  }
  ctx.api = async (urlPath, opts = {}) => {
    const res = await httpJson(baseUrl, opts.method || "GET", urlPath, opts.body);
    if (res.status >= 400) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.body;
  };
  const S = vm.runInContext("S", ctx);
  ctx.adoptState(projectData);
  S.cur = projectData.project?.id || projectData.id;
  S.route = { view: "home" };
  return { ctx, S, window, document, storage };
}

test("Full-stack Home Overview E2E: visits persistence, Option 1 ledger across 3/7/30d, #pano preservation, and ZH localization", async t => {
  const prevBrowserFile = process.env.PENECHO_BROWSER_FILE;
  fs.mkdirSync(os.tmpdir(), { recursive: true });
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-home-e2e-"));
  const stateDir = path.join(rootDir, "state");
  const docsPath = path.join(rootDir, "project-docs");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(docsPath, { recursive: true });
  process.env.PENECHO_BROWSER_FILE = path.join(rootDir, "browser.json");
  t.after(() => {
    if (prevBrowserFile === undefined) delete process.env.PENECHO_BROWSER_FILE;
    else process.env.PENECHO_BROWSER_FILE = prevBrowserFile;
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  // Seed workflows.json role pins (Coding -> claude-opus-4-6, Review -> gpt-5.2)
  fs.writeFileSync(path.join(stateDir, "workflows.json"), JSON.stringify({
    roles: {
      coding: ["claude-opus-4-6"],
      review: ["gpt-5.2"],
    },
  }, null, 2));

  const now = Date.now();
  const day = 86_400_000;

  // --- Boot Server #1, create project in empty docsPath, then seed tasks ---
  let srv1 = await startIsolatedServer(t, stateDir);
  const project = srv1.service.store.create({ name: "E2E Home Project", docsPath });

  // Seed 22 tasks in docsPath:
  // 1) Older 25-day-old finished task (will be visited and promoted to #1!)
  writePlainTask(docsPath, {
    slug: "legacy-auth-cleanup",
    title: "Legacy Auth Token Cleanup",
    updatedAtMs: now - 25 * day,
  });
  // 2) Two reviewed workflow tasks with [P0]/[P1] findings (one fixed within 2d, one open within 5d)
  writeReviewedTask(docsPath, {
    slug: "fix-checkout-rounding",
    title: "Fix Checkout Rounding",
    workflowId: "coding",
    reviewAt: now - 1 * day,
    fixAt: now - 1 * day + 600_000,
    model: "gpt-5.2",
    findings: [
      "- [P0] Rounding drops cents on multi-currency invoices",
      "- [P1] Tax total diverges from subtotal sum",
    ],
    p0: 1, p1: 1, p2: 1, p3: 0,
  });
  writeReviewedTask(docsPath, {
    slug: "audit-mobile-spacing",
    title: "Audit Mobile Spacing",
    workflowId: "ui-design",
    reviewAt: now - 5 * day,
    fixAt: null,
    model: "claude-sonnet-4-6",
    findings: [
      "- [P1][UI] Filter chips overflow horizontally on 375px screens",
      "- [P2] Subtle contrast drop in dark border",
    ],
    p0: 0, p1: 1, p2: 1, p3: 0,
  });
  // 3) Scored Coding & Design tasks (Rated locally with >= 5 user-marked runs + collecting < 5) + additional recent tasks so total = 22
  writePlainTask(docsPath, {
    slug: "scored-coding-ranked",
    title: "Refactor Token Parser",
    updatedAtMs: now - 2 * 3600_000,
    workRuns: [
      ...Array.from({ length: 10 }, (_, i) => ({
        agent: "claude", model: "claude-opus-4-6", kind: "build", score: 4.8,
        rating: i === 9 ? "bad" : "good", verdict: i === 9 ? "caveats" : "ready",
        at: now - (2 + i * 3) * 3600_000,
      })),
      { agent: "kimi", model: "kimi-k2.5", kind: "build", score: 4.2, rating: "good", verdict: "caveats", at: now - 8 * 3600_000 },
      { agent: "kimi", model: "kimi-k2.5", kind: "build", score: 4.4, rating: "bad", verdict: "ready", at: now - 20 * 3600_000 },
    ],
  });
  writePlainTask(docsPath, {
    slug: "scored-design-30d",
    title: "Homepage Design Exploration",
    updatedAtMs: now - 10 * day,
    workRuns: Array.from({ length: 10 }, (_, i) => ({
      agent: "claude", model: "claude-sonnet-4-6", kind: "design", score: 4.8,
      rating: "good", verdict: "ready", at: now - (10 + i * 0.5) * day,
    })),
  });
  for (let i = 1; i <= 17; i++) {
    writePlainTask(docsPath, {
      slug: `recent-task-${String(i).padStart(2, "0")}`,
      title: `Recent Task ${i}`,
      updatedAtMs: now - (i + 2) * 3600_000,
    });
  }
  srv1.service.changed(project);

  const promotedAt = now - 1000;
  const postVisits = await httpJson(srv1.baseUrl, "POST", `/api/lines/projects/${project.id}/visits`, {
    visits: { "legacy-auth-cleanup": promotedAt },
    seed: { "fix-checkout-rounding": now - 60_000 },
  });
  assert.equal(postVisits.status, 200);
  assert.equal(postVisits.body.ok, true);
  assert.equal(postVisits.body.visits["legacy-auth-cleanup"], promotedAt);
  assert.equal(fs.existsSync(path.join(stateDir, "home-metrics.sqlite")), true, "home-metrics.sqlite written in stateDir");
  assert.equal(fs.existsSync(path.join(docsPath, "home-metrics.sqlite")), false, "never written inside docsPath");

  // --- Restart service completely to verify SQLite visit persistence across restart ---
  await srv1.closeAll();
  const srv2 = await startIsolatedServer(t, stateDir);

  const projRes = await httpJson(srv2.baseUrl, "GET", `/api/lines/projects/${project.id}/state`);
  assert.equal(projRes.status, 200);
  const statsRes = await httpJson(srv2.baseUrl, "GET", `/api/lines/projects/${project.id}/home-statistics`);
  assert.equal(statsRes.status, 200);

  // Verify persisted visits survived restart
  assert.equal(statsRes.body.visits["legacy-auth-cleanup"], promotedAt);
  assert.equal(statsRes.body.visits["fix-checkout-rounding"], now - 60_000);
  assert.deepEqual(Object.keys(statsRes.body.periods).map(Number).sort((a, b) => a - b), [1, 3, 7, 30]);

  // --- Feed real HTTP payloads into real client scripts (state.js + stats.js + desk.js + pages.js + i18n.js) ---
  const { ctx, document } = createClientHarness({ projectData: projRes.body, baseUrl: srv2.baseUrl, lang: "en" });
  const p = vm.runInContext("project()", ctx);
  assert.ok(p && p.id === project.id, "adoptState ingested project state from HTTP GET /state");

  // Sync persisted server visits into client state
  assert.equal(ctx.syncLineVisits(p, statsRes.body.visits), true);

  // Render full Home page via pages.js homeHTML
  const homeHtml = vm.runInContext("homeHTML", ctx)(p);
  document.querySelector("#view").innerHTML = homeHtml;

  // Verify #hmAnswers / Needs you is omitted and #pano is preserved below .home-overview
  assert.equal(document.querySelector("#hmAnswers"), null, "#hmAnswers must be absent on Home");
  assert.doesNotMatch(homeHtml, /<h2>Needs you<\/h2>/, "Needs you heading must not appear on Home");
  assert.ok(document.querySelector("#pano"), "#pano (All tasks) must remain intact");
  assert.deepEqual([...document.querySelector(".home-overview").children].map(el => el.id), ["hmRecent", "hmStatistics"]);

  // Verify #hmRecent renders 20 visit-ordered tasks with the older visited task promoted to #1
  const recentBtns = [...document.querySelectorAll('#hmRecent [data-act="open-line"]')];
  assert.equal(recentBtns.length, 20, "Recent tasks displays up to 20 items");
  assert.equal(recentBtns[0].dataset.line, "legacy-auth-cleanup", "Visited older task is promoted to #1");
  assert.equal(recentBtns[1].dataset.line, "fix-checkout-rounding", "Second visited task is #2");
  const recentMore = document.querySelector('#hmRecent [data-act="home-recent-more"]');
  assert.ok(recentMore, "Mobile Show all N toggle exists when > 6 items");
  assert.equal(recentMore.textContent, "Show all 20");

  // Seed HOME_STAT with real HTTP payload and paint Option 1 statistics
  vm.runInContext("HOME_STAT", ctx).set(p.id, {
    data: statsRes.body,
    pending: false,
    rev: p.rev || "",
    at: Date.now(),
    error: false,
  });
  vm.runInContext("paintHomeStatistics", ctx)(p);

  // Default 7-day period checks: both reviewed jobs (1d and 5d) appear
  const periodBtns = [...document.querySelectorAll('[data-act="home-stat-period"]')];
  assert.deepEqual(periodBtns.map(b => b.textContent), ["3 days", "7 days", "30 days"]);
  const kpis7 = [...document.querySelectorAll(".home-wf-kpi")].map(el => [el.querySelector("strong").textContent, el.querySelector("span").textContent]);
  assert.deepEqual(kpis7, [
    ["2", "Results checked"],
    ["1", "P0 caught"],
    ["2", "P1 caught"],
    ["50%", "Auto-fixed (1/2)"],
  ]);

  // Switch to 3 days -> only 1-day-old coding job remains (100% auto-fixed)
  ctx.ACT["home-stat-period"](document.querySelector('[data-act="home-stat-period"][data-period="3"]'));
  const kpis3 = [...document.querySelectorAll(".home-wf-kpi")].map(el => [el.querySelector("strong").textContent, el.querySelector("span").textContent]);
  assert.equal(kpis3[0][0], "1");
  assert.equal(kpis3[3][0], "100%");
  assert.equal(kpis3[3][1], "Auto-fixed (1/1)");

  // Switch back to 7 days and verify category filter + findings expansion
  ctx.ACT["home-stat-period"](document.querySelector('[data-act="home-stat-period"][data-period="7"]'));
  const uiCatBtn = document.querySelector('[data-act="home-wf-cat"][data-val="ui"]');
  assert.ok(uiCatBtn, "UI / UX category row rendered");
  ctx.ACT["home-wf-cat"](uiCatBtn);
  const filteredJobs = [...document.querySelectorAll('[data-act="home-wf-job"]')];
  assert.equal(filteredJobs.length, 1);
  assert.match(filteredJobs[0].textContent, /Audit Mobile Spacing/);
  ctx.ACT["home-wf-clear"]();
  assert.equal(document.querySelectorAll('[data-act="home-wf-job"]').length, 2);

  // Expand findings on Fix Checkout Rounding
  const checkoutJobBtn = [...document.querySelectorAll('[data-act="home-wf-job"]')].find(b => /Fix Checkout Rounding/.test(b.textContent));
  assert.ok(checkoutJobBtn);
  ctx.ACT["home-wf-job"](checkoutJobBtn);
  const findingsEl = document.querySelector(".home-tn-findings");
  assert.ok(findingsEl);
  assert.match(findingsEl.textContent, /\[P0\]Rounding drops cents on multi-currency invoices/);
  assert.match(findingsEl.textContent, /Checked by gpt-5\.2/);
  assert.equal(findingsEl.querySelector('[data-act="open-line"]').textContent, "Open Task");

  // Switch to Review role tab and verify Review-specific columns (Checks, P0/P1 caught, Auto-fixed)
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Review"]'));
  const reviewHeaders = [...document.querySelectorAll(".home-mod-table thead th")].map(th => th.textContent);
  assert.deepEqual(reviewHeaders, ["Model & routing", "Checks", "P0/P1 caught", "Auto-fixed", "Experience Rate", "Runs"]);
  assert.match(document.querySelector(".home-role-hint").textContent, /Workflow role Review pins gpt-5\.2/);

  // Switch to 30 days + Design role -> 10-day-old Design runs are ranked
  ctx.ACT["home-stat-period"](document.querySelector('[data-act="home-stat-period"][data-period="30"]'));
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Design"]'));
  const designRows = [...document.querySelectorAll(".home-mod-table tbody .home-mod-model")].map(el => el.textContent);
  assert.ok(designRows.includes("claude-sonnet-4-6"), "30-day Design model appears in Design role tab");

  // --- Switch to Simplified Chinese and verify full Option 1 translation ---
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="All roles"]'));
  ctx.ACT["home-stat-period"](document.querySelector('[data-act="home-stat-period"][data-period="7"]'));
  // Verify collecting models are folded by default and toggle expands them cleanly
  const colToggleEn = document.querySelector('[data-act="home-mod-collecting"]');
  assert.ok(colToggleEn, "Collecting toggle shown when both ranked and collecting rows exist");
  assert.equal(colToggleEn.getAttribute("aria-expanded"), "false");
  assert.match(colToggleEn.textContent, /^Show \d+ collecting models? \(< 5 feedback Runs\)$/);
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 0, "Collecting rows hidden before toggle");

  ctx.linesSetLang("zh", { persist: true, dispatch: false });
  vm.runInContext("paintHomeRecent", ctx)(p);
  vm.runInContext("paintHomeStatistics", ctx)(p);
  ctx.linesTranslateTree(document.querySelector("#view"));

  const colToggleZhCollapsed = document.querySelector('[data-act="home-mod-collecting"]');
  assert.ok(colToggleZhCollapsed);
  assert.match(colToggleZhCollapsed.textContent, /^展开 \d+ 个数据收集中模型（有反馈的运行少于 5 次）$/);

  // Expand collecting rows in ZH mode
  ctx.ACT["home-mod-collecting"](colToggleZhCollapsed);
  const colToggleZhOpen = document.querySelector('[data-act="home-mod-collecting"]');
  assert.equal(colToggleZhOpen.getAttribute("aria-expanded"), "true");
  assert.equal(colToggleZhOpen.textContent, "收起数据收集中模型");

  const overview = document.querySelector(".home-overview");
  const zhText = overview.textContent;

  // Static & dynamic Chinese translations in live rendered DOM
  assert.match(zhText, /工作流与模型表现/);
  assert.match(zhText, /3 天/);
  assert.match(zhText, /7 天/);
  assert.match(zhText, /30 天/);
  assert.match(zhText, /工作流如何帮到你/);
  assert.match(zhText, /已检查结果/);
  assert.match(zhText, /发现 P0/);
  assert.match(zhText, /发现 P1/);
  assert.match(zhText, /自动修复 \(1\/2\)/);
  assert.match(zhText, /按问题类型/);
  assert.match(zhText, /代码 \/ 缺陷/);
  assert.match(zhText, /界面 \/ 体验/);
  assert.match(zhText, /发现来源/);
  assert.match(zhText, /挑战者/);
  assert.match(zhText, /工作流/);
  assert.match(zhText, /近期已检查任务 \(2\)/);
  assert.match(zhText, /由 gpt-5\.2 检查/);
  assert.match(zhText, /打开任务/);
  assert.match(zhText, /各角色模型表现/);
  assert.match(zhText, /最近 7 天/);
  assert.match(zhText, /全部角色/);
  assert.match(zhText, /编码/);
  assert.match(zhText, /设计/);
  assert.match(zhText, /研究/);
  assert.match(zhText, /规划/);
  assert.match(zhText, /评审/);
  assert.match(zhText, /写作/);
  assert.match(zhText, /模型与路由/);
  assert.match(zhText, /工作流角色/);
  assert.match(zhText, /体验评分/);
  assert.match(zhText, /未达预期/);
  assert.match(zhText, /保留 \/ 换用/);
  assert.match(zhText, /收起数据收集中模型/);
  assert.match(zhText, /收集中（有反馈的运行少于 5 次）/);
  assert.match(zhText, /收集中（2\/5）/);
  assert.match(zhText, /显示全部 20 项/);
  assert.match(document.querySelector(".home-role-hint").textContent, /当前设置已将 claude-opus-4-6, gpt-5\.2 固定到工作流角色；行内标签展示各模型各次运行的实际路由方式。/);

  // data-no-i18n task titles, model names, and raw finding text must remain intact!
  assert.equal(document.querySelector('#hmRecent .home-recent-name').textContent, "Legacy Auth Token Cleanup");
  assert.match(document.querySelector(".home-tn-findings").textContent, /Rounding drops cents on multi-currency invoices/);
  const modelNamesZh = [...document.querySelectorAll(".home-mod-model")].map(el => el.textContent);
  assert.ok(modelNamesZh.includes("claude-opus-4-6"), "data-no-i18n model name preserved");
  assert.ok(modelNamesZh.includes("kimi-k2.5"), "collecting data-no-i18n model name preserved");

  // Also check Review tab translated cleanly in ZH
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Review"]'));
  const reviewHeadersZh = [...document.querySelectorAll(".home-mod-table thead th")].map(th => th.textContent);
  assert.deepEqual(reviewHeadersZh, ["模型与路由", "检查次数", "发现 P0/P1", "自动修复", "体验评分", "运行"]);
  assert.match(document.querySelector(".home-role-hint").textContent, /工作流角色 评审 已固定 gpt-5\.2。标签展示各模型实际的运行路由；各列展示检查次数、发现 P0\/P1 与自动修复率。/);

  // Zero leaked legacy Line/Work nouns anywhere in translated UI labels
  const uiOnlyText = [...overview.querySelectorAll("h2, h3, h4, th, .home-wf-kpi span, .home-role-tabs button, .home-role-hint, .home-collecting-head td")]
    .map(el => el.textContent)
    .join(" | ");
  assert.doesNotMatch(uiOnlyText, /\b(?:Line|Lines|Work|Works)\b/, "No untranslated Line/Work nouns leak into ZH UI");
});

test("Wave 1 P1 fixes E2E: merged rows, per-Run routing badges, empty w.kind workflow step roles, folded Collecting toggle, and the page styles", async t => {
  // 4) The page styles hide the desktop cells of the model rows on a phone
  const bundleCss = require("../../tooling/build/web.cjs").readable("lines.css");
  assert.ok(
    bundleCss.includes(".home-mod-table td.home-mod-desktop"),
    "the page styles must contain .home-mod-table td.home-mod-desktop"
  );

  const prevBrowserFile = process.env.PENECHO_BROWSER_FILE;
  fs.mkdirSync(os.tmpdir(), { recursive: true });
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-home-p1-e2e-"));
  const stateDir = path.join(rootDir, "state");
  const docsPath = path.join(rootDir, "project-docs");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(docsPath, { recursive: true });
  process.env.PENECHO_BROWSER_FILE = path.join(rootDir, "browser.json");
  t.after(() => {
    if (prevBrowserFile === undefined) delete process.env.PENECHO_BROWSER_FILE;
    else process.env.PENECHO_BROWSER_FILE = prevBrowserFile;
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  // Seed a custom workflow with an `easy-coding` step role
  const easyWfDir = path.join(stateDir, "workflows", "mine", "easy-patch");
  fs.mkdirSync(easyWfDir, { recursive: true });
  fs.writeFileSync(path.join(easyWfDir, "workflow.md"), [
    "---",
    "format: 1",
    "id: easy-patch",
    "name: Easy patch",
    "version: 1.0.0",
    "description: Small patch using easy-coding step role.",
    "author: PenEcho",
    "max works: 2",
    "---",
    "",
    "# Easy patch",
    "",
    "Apply a focused patch.",
    "",
    "## Step 1 · Patch",
    "- id: patch",
    "- type: normal",
    "- role: easy-coding",
    "",
    "Apply the patch directly.",
  ].join("\n"));

  // Intentionally pin ONLY `manual-pinned-model` in Coding and `gpt-5.2` in Review so we prove
  // row routing badges follow each Run's actual record rather than Settings pins!
  fs.writeFileSync(path.join(stateDir, "workflows.json"), JSON.stringify({
    roles: {
      coding: ["manual-pinned-model"],
      review: ["gpt-5.2"],
    },
  }, null, 2));

  const now = Date.now();
  const hour = 3600_000;

  const writeCustomRunsTask = (slug, title, { workflowId = "", runs }) => {
    const workDir = path.join(docsPath, "works", slug);
    fs.mkdirSync(workDir, { recursive: true });
    const ask = F.askStep({ words: title, ...(workflowId ? { via: F.WORKFLOW_VIA } : {}) });
    const steps = [ask];
    runs.forEach((run, idx) => {
      const n = idx + 1;
      const endIso = new Date(run.at).toISOString();
      const startIso = new Date(run.at - 60_000).toISOString();
      const front = [
        "---",
        `line: ../../lines/${slug}.md`,
        `step: Work ${n}`,
        `who: @${run.agent || "claude"}`,
        `started at: ${startIso}`,
        `ended at: ${endIso}`,
        `resolved model: ${run.model}`,
        `effort: ${run.effort || "high"}`,
        ...(run.rating ? [`rating: ${run.rating}`] : []),
        ...(run.userScore != null ? [`user score: ${run.userScore}`] : []),
        ...(run.score != null ? [`orch score: ${run.score}`] : []),
        ...(run.kind ? [`orch kind: ${run.kind}`] : []),
        ...(run.verdict ? [`orch verdict: ${run.verdict}`] : []),
        ...(run.score != null ? ["orch scope: standard"] : []),
        ...(run.workflowId ? [`workflow marker: <!-- penecho: workflow="${run.workflowId}" -->`] : []),
        ...(run.workflowRun ? [`workflow run: ${run.workflowRun}`] : []),
        ...(run.workflowStep ? [`workflow step: ${run.workflowStep}`] : []),
        ...(run.autopilot ? [`autopilot: ${run.autopilot}`] : []),
        ...(run.autopilotCategory ? [`autopilot category: ${run.autopilotCategory}`] : []),
        "---",
        "",
        `# Work ${n}: ${title}`,
        "",
        "Completed step.",
      ].join("\n");
      fs.writeFileSync(path.join(workDir, `work-${n}.md`), front);
      const wStep = F.workStep({ kind: "work", who: run.agent || "claude", done: true, took: "1m" });
      F.closeStep(wStep, { slug, took: "1m", summary: "Done", hasDetail: true });
      wStep.id = `work-${n}`;
      steps.push(wStep);
    });
    let lineMd = F.initialLine({ title, id: `P1-${slug}`, status: "done", who: "claude", steps });
    if (workflowId) {
      lineMd = F.setFront(lineMd, { workflow: workflowId, "workflow run": "1", "workflow state": "done" });
    }
    fs.mkdirSync(path.join(docsPath, "lines"), { recursive: true });
    fs.writeFileSync(path.join(docsPath, "lines", `${slug}.md`), lineMd);
  };

  let srv1 = await startIsolatedServer(t, stateDir);
  const project = srv1.service.store.create({ name: "P1 E2E Project", docsPath });

  // 1) Merged single row per model across 2 runners (claude, opencode) and 3 efforts (high, medium, low)
  //    AND route="manual" even though `manual-pinned-model` IS pinned in workflows.json!
  //    10 user-marked runs so it clears the local 5-feedback-Run threshold.
  writeCustomRunsTask("p1-manual-merged", "Handle manual coding items", {
    runs: [
      { agent: "claude", model: "anthropic/manual-pinned-model", effort: "high", kind: "build", rating: "good", score: 4.9, verdict: "ready", at: now - 2 * hour },
      { agent: "claude", model: "manual-pinned-model", effort: "high", kind: "build", rating: "good", score: 4.7, verdict: "ready", at: now - 3 * hour },
      { agent: "opencode", model: "manual-pinned-model", effort: "medium", kind: "build", rating: "good", score: 4.1, verdict: "caveats", at: now - 4 * hour },
      { agent: "claude", model: "manual-pinned-model", effort: "low", kind: "build", rating: "bad", score: 3.3, verdict: "fix", at: now - 5 * hour },
      ...Array.from({ length: 6 }, (_, i) => ({
        agent: "claude", model: "manual-pinned-model", effort: "high", kind: "build", rating: i < 4 ? "good" : "bad", score: 4.0, verdict: "ready", at: now - (6 + i) * hour,
      })),
    ],
  });

  // 2) Workflow-only model (UNPINNED in workflows.json, runs via `easy-patch` step role `easy-coding` with EMPTY orch kind!)
  writeCustomRunsTask("p1-easy-wf", "Item alpha", {
    workflowId: "easy-patch",
    runs: Array.from({ length: 10 }, (_, i) => ({
      agent: i % 3 === 2 ? "claude" : "codex",
      model: "wf-easy-model",
      effort: i % 3 === 1 ? "medium" : "high",
      rating: "good",
      score: 4.8,
      verdict: "ready",
      workflowId: "easy-patch",
      workflowRun: i + 1,
      workflowStep: "patch",
      at: now - (2 + i) * hour,
    })),
  });

  // 3) AutoCopilot-only model (via autopilot frontmatter, UNPINNED)
  writeCustomRunsTask("p1-auto-only", "Item beta", {
    runs: Array.from({ length: 10 }, (_, i) => ({
      agent: "codex",
      model: "auto-only-model",
      effort: "medium",
      rating: i === 9 ? "bad" : "good",
      score: 4.5,
      verdict: i === 9 ? "caveats" : "ready",
      autopilot: i % 3 === 2 ? "keywords" : "chosen",
      autopilotCategory: "build",
      at: now - (2 + i) * hour,
    })),
  });

  // 4) Mixed model (both workflow-step runs AND autopilot runs -> route: "mixed" / "Workflow + AutoCopilot")
  writeCustomRunsTask("p1-mixed-wf", "Item gamma", {
    workflowId: "coding",
    runs: Array.from({ length: 5 }, (_, i) => ({
      agent: "claude", model: "mixed-route-model", effort: "high", rating: "good", score: 4.8, verdict: "ready", workflowId: "coding", workflowRun: i + 1, workflowStep: "build", at: now - (2 + i) * hour,
    })),
  });
  writeCustomRunsTask("p1-mixed-auto", "Item delta", {
    runs: Array.from({ length: 5 }, (_, i) => ({
      agent: "claude", model: "mixed-route-model", effort: i % 2 === 0 ? "medium" : "high", rating: "good", score: 4.5, verdict: "ready", autopilot: "chosen", autopilotCategory: "build", at: now - (7 + i) * hour,
    })),
  });

  // 5) Workflow-step runs for `planning` (large-feature step `plan`) and `design` (ui-design step `design`),
  //    both with neutral titles and NO `orch kind` so orchestrator.history() yields empty `w.kind`!
  writeCustomRunsTask("p1-wf-plan", "Item epsilon", {
    workflowId: "large-feature",
    runs: Array.from({ length: 10 }, (_, i) => ({
      agent: "claude", model: "wf-planner-model", effort: "high", rating: "good", score: 4.8, verdict: "ready", workflowId: "large-feature", workflowRun: i + 1, workflowStep: "plan", at: now - (2 + i) * hour,
    })),
  });
  writeCustomRunsTask("p1-wf-design", "Item zeta", {
    workflowId: "ui-design",
    runs: Array.from({ length: 10 }, (_, i) => ({
      agent: "gemini", model: "wf-designer-model", effort: "high", rating: "good", score: 4.7, verdict: "ready", workflowId: "ui-design", workflowRun: i + 1, workflowStep: "design", at: now - (2 + i) * hour,
    })),
  });

  // 6) One collecting Coding model (< 5 feedback runs) so the folded Collecting toggle is exercised
  writeCustomRunsTask("p1-collecting", "Item eta", {
    runs: [
      { agent: "kimi", model: "collecting-model", effort: "medium", kind: "build", rating: "good", score: 4.3, verdict: "caveats", at: now - 3 * hour },
    ],
  });

  srv1.service.changed(project);

  // Confirm orchestrator.history() truly produced empty w.kind ("") for our workflow-step runs!
  const hist = srv1.service.orchestrator.history(project);
  for (const slug of ["p1-easy-wf", "p1-wf-plan", "p1-wf-design"]) {
    const entries = hist.filter(w => w.l.slug === slug);
    assert.ok(entries.length === 10, `Expected 10 history entries for ${slug}`);
    assert.ok(entries.every(w => w.kind === ""), `Expected empty w.kind for ${slug}, got ${entries.map(w => w.kind).join(",")}`);
  }

  // Warm SQLite via HTTP, then restart server to confirm persistence through SQLite
  const warmRes = await httpJson(srv1.baseUrl, "GET", `/api/lines/projects/${project.id}/home-statistics`);
  assert.equal(warmRes.status, 200);
  assert.equal(fs.existsSync(path.join(stateDir, "home-metrics.sqlite")), true);

  await srv1.closeAll();
  const srv2 = await startIsolatedServer(t, stateDir);
  const projRes = await httpJson(srv2.baseUrl, "GET", `/api/lines/projects/${project.id}/state`);
  const statsRes = await httpJson(srv2.baseUrl, "GET", `/api/lines/projects/${project.id}/home-statistics`);
  assert.equal(projRes.status, 200);
  assert.equal(statsRes.status, 200);

  const mbr7 = statsRes.body.periods[7].modelsByRole;

  // Verify Fix 1: merged single row across multiple runners & efforts
  const manualCodingRows = mbr7.Coding.filter(r => r.model === "manual-pinned-model");
  assert.equal(manualCodingRows.length, 1, "Multiple runners/efforts merged into ONE Coding row");
  assert.equal(manualCodingRows[0].runs, 10);
  assert.equal(manualCodingRows[0].scored, 10);
  assert.equal(manualCodingRows[0].runner, "claude");
  assert.equal(manualCodingRows[0].effort, "high");
  assert.equal(manualCodingRows[0].pinned, true, "Model is pinned in workflows.json");
  assert.equal(manualCodingRows[0].route, "manual", "Route reflects actual Manual runs, NOT Settings pin");

  // Verify Fix 3: workflow-step runs with empty w.kind counted under easy-coding->Coding, planning->Planning, design->Design
  assert.equal(mbr7.Coding.filter(r => r.model === "wf-easy-model").length, 1);
  assert.equal(mbr7.Coding.find(r => r.model === "wf-easy-model").route, "workflow");
  assert.equal(mbr7.Planning.filter(r => r.model === "wf-planner-model").length, 1);
  assert.equal(mbr7.Planning.find(r => r.model === "wf-planner-model").route, "workflow");
  assert.equal(mbr7.Design.filter(r => r.model === "wf-designer-model").length, 1);
  assert.equal(mbr7.Design.find(r => r.model === "wf-designer-model").route, "workflow");

  // Verify Fix 2: all 4 per-Run route types in Coding
  const routeByModel = Object.fromEntries(mbr7.Coding.map(r => [r.model, r.route]));
  assert.equal(routeByModel["wf-easy-model"], "workflow");
  assert.equal(routeByModel["auto-only-model"], "autopilot");
  assert.equal(routeByModel["mixed-route-model"], "mixed");
  assert.equal(routeByModel["manual-pinned-model"], "manual");

  // --- Render in real client DOM (EN then ZH) ---
  const { ctx, document } = createClientHarness({ projectData: projRes.body, baseUrl: srv2.baseUrl, lang: "en" });
  const p = vm.runInContext("project()", ctx);
  document.querySelector("#view").innerHTML = vm.runInContext("homeHTML", ctx)(p);
  vm.runInContext("HOME_STAT", ctx).set(p.id, {
    data: statsRes.body, pending: false, rev: p.rev || "", at: Date.now(), error: false,
  });
  vm.runInContext("paintHomeStatistics", ctx)(p);

  // Switch to Coding tab and inspect merged rows + all 4 EN routing badges + folded Collecting toggle
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Coding"]'));
  const readVisibleBadges = () => Object.fromEntries(
    [...document.querySelectorAll(".home-mod-table tbody tr")].filter(tr => tr.querySelector(".home-mod-model")).map(tr => [
      tr.querySelector(".home-mod-model").textContent,
      { text: tr.querySelector(".home-mod-route").textContent, cls: tr.querySelector(".home-mod-route").className },
    ])
  );

  // Collecting row is folded initially
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 0);
  const toggleEn = document.querySelector('[data-act="home-mod-collecting"]');
  assert.ok(toggleEn);
  assert.equal(toggleEn.textContent, "Show 1 collecting model (< 5 feedback Runs)");
  assert.equal(toggleEn.getAttribute("aria-expanded"), "false");

  const enBadges = readVisibleBadges();
  assert.deepEqual(enBadges, {
    "wf-easy-model": { text: "Workflow role", cls: "home-mod-route is-pin" },
    "mixed-route-model": { text: "Workflow + AutoCopilot", cls: "home-mod-route is-pin" },
    "auto-only-model": { text: "AutoCopilot", cls: "home-mod-route" },
    "manual-pinned-model": { text: "Manual", cls: "home-mod-route is-manual" },
  });
  assert.match(
    document.querySelector(".home-role-hint").textContent,
    /Workflow role Coding currently pins manual-pinned-model; row badges show how each model's runs were actually routed\./
  );

  // Expand folded Collecting toggle in EN, then collapse again
  ctx.ACT["home-mod-collecting"](toggleEn);
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 1);
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').textContent, "Hide collecting models");
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').getAttribute("aria-expanded"), "true");
  assert.equal(document.querySelector(".home-mod-muted .home-mod-model").textContent, "collecting-model");
  ctx.ACT["home-mod-collecting"](document.querySelector('[data-act="home-mod-collecting"]'));
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 0);

  // Verify Planning & Design tabs show the empty-w.kind workflow-step models
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Planning"]'));
  assert.deepEqual(
    [...document.querySelectorAll(".home-mod-table tbody .home-mod-model")].map(el => el.textContent),
    ["wf-planner-model"]
  );
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Design"]'));
  assert.deepEqual(
    [...document.querySelectorAll(".home-mod-table tbody .home-mod-model")].map(el => el.textContent),
    ["wf-designer-model"]
  );

  // Switch back to Coding and switch language to ZH -> verify new badges, collecting toggle, and roleHint
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Coding"]'));
  ctx.linesSetLang("zh", { persist: true, dispatch: false });
  vm.runInContext("paintHomeStatistics", ctx)(p);

  const zhBadges = readVisibleBadges();
  assert.deepEqual(zhBadges, {
    "wf-easy-model": { text: "工作流角色", cls: "home-mod-route is-pin" },
    "mixed-route-model": { text: "工作流 + AutoCopilot", cls: "home-mod-route is-pin" },
    "auto-only-model": { text: "AutoCopilot", cls: "home-mod-route" },
    "manual-pinned-model": { text: "手动", cls: "home-mod-route is-manual" },
  });
  assert.equal(
    document.querySelector(".home-role-hint").textContent,
    "工作流角色 编码 当前已固定 manual-pinned-model；行内标签展示各模型各次运行的实际路由方式。"
  );

  // Collecting toggle in ZH (expand -> collapse)
  const toggleZh = document.querySelector('[data-act="home-mod-collecting"]');
  assert.equal(toggleZh.textContent, "展开 1 个数据收集中模型（有反馈的运行少于 5 次）");
  ctx.ACT["home-mod-collecting"](toggleZh);
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').textContent, "收起数据收集中模型");
  const headsZh = [...document.querySelectorAll(".home-collecting-head td")].map(td => td.textContent);
  assert.ok(headsZh.includes("收集中（有反馈的运行少于 5 次）"), `Expected Collecting header in ${JSON.stringify(headsZh)}`);
  assert.equal(document.querySelector(".home-mod-muted .home-mod-model").textContent, "collecting-model");

  // Unpinned roleHint in ZH (Writing has no pins)
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Writing"]'));
  assert.equal(
    document.querySelector(".home-role-hint").textContent,
    "未为 写作 固定模型；行内标签展示各模型各次运行的实际路由方式。"
  );
});

test("i18n Option 1 complete PHRASES, PATTERNS, and MIXED_HTML coverage in ZH mode", () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="host"></div></body></html>');
  const storage = makeStorage({ "penecho-language": "zh" });
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage: storage,
    MutationObserver: class { observe() {} disconnect() {} },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readClient("i18n.js"), ctx, { filename: "i18n.js" });

  // Exact static phrases
  const exactPairs = {
    "Workflows & model performance": "工作流与模型表现",
    "3 days": "3 天",
    "7 days": "7 天",
    "30 days": "30 天",
    "How workflows helped": "工作流如何帮到你",
    "Results checked": "已检查结果",
    "P0 caught": "发现 P0",
    "P1 caught": "发现 P1",
    "Auto-fixed": "自动修复",
    "Issues found by type": "按问题类型",
    "Code / Bug": "代码 / 缺陷",
    "UI / UX": "界面 / 体验",
    "Data": "数据",
    "Acceptance": "验收",
    "Security": "安全",
    "Caught by": "发现来源",
    "Challengers": "挑战者",
    "Workflows": "工作流",
    "Needs manual fix": "需手动修复",
    "Fix in progress": "修复进行中",
    "No P0/P1": "无 P0/P1",
    "Open Task": "打开任务",
    "Clear": "清除",
    "Reset filter": "重置筛选",
    "Show fewer": "收起",
    "Click a category, challenger, or job to inspect findings": "点击分类、挑战者或任务查看具体发现",
    "Checked with no finding text saved.": "已检查，未保存具体发现内容。",
    "No checked jobs match this filter.": "没有符合当前筛选条件的已检查任务。",
    "None yet": "暂无",
    "Model performance by role": "各角色模型表现",
    "All roles": "全部角色",
    "Coding": "编码",
    "Design": "设计",
    "Research": "研究",
    "Planning": "规划",
    "Review": "评审",
    "Writing": "写作",
    "Model & routing": "模型与路由",
    "Workflow role": "工作流角色",
    "Workflow + AutoCopilot": "工作流 + AutoCopilot",
    "AutoCopilot": "AutoCopilot",
    "Manual": "手动",
    "Score": "得分",
    "Rating": "评分",
    "Ready rate": "一次就绪率",
    "Pass rate": "通过率",
    "Runs": "运行",
    "Checks": "检查次数",
    "P0/P1 caught": "发现 P0/P1",
    "Sort:": "排序：",
    "Collecting (< 3 scored runs)": "收集中（少于 3 次已评分运行）",
    "Hide collecting models": "收起数据收集中模型",
    "Review shows Checks, P0/P1 caught, and Auto-fixed rate; badges show each model's actual run routing.": "评审视图展示检查次数、发现 P0/P1 与自动修复率；标签展示各模型实际的运行路由。",
    "Filter by role": "按角色筛选",
    "Sort models": "模型排序",
    "Period": "时间范围",
  };
  for (const [en, zh] of Object.entries(exactPairs)) {
    assert.equal(ctx.linesT(en), zh, `PHRASES "${en}"`);
  }

  // Dynamic PATTERNS
  const patternPairs = {
    "Auto-fixed (4/6)": "自动修复 (4/6)",
    "Recent checked jobs (12)": "近期已检查任务 (12)",
    "Last 3 days": "最近 3 天",
    "Checked by claude-sonnet-5-5": "由 claude-sonnet-5-5 检查",
    "Collecting (2/3 scored)": "收集中（已评分 2/3）",
    "Show all 9 ranked models": "显示全部 9 个已排名模型",
    "Show 1 collecting model (< 3 scored)": "展开 1 个数据收集中模型（< 3 次评分）",
    "Show 3 collecting models (< 3 scored)": "展开 3 个数据收集中模型（< 3 次评分）",
    "Show all 14 checked jobs": "显示全部 14 个已检查任务",
    "Show all 20": "显示全部 20 项",
    "No workflow checks ran in the last 3 days.": "最近 3 天暂无工作流检查记录。",
    "No model runs recorded in the last 7 days.": "最近 7 天暂无模型运行记录。",
    "No ranked models for Coding in the last 7 days yet.": "最近 7 天暂无「编码」的已排名模型。",
    "No ranked models for All roles in the last 30 days yet.": "最近 30 天暂无「全部角色」的已排名模型。",
    "Structured P0/P1 verdicts since Dec 9": "自 Dec 9 起记录结构化 P0/P1 结论",
    "1,200 checked": "已检查 1,200 项",
    "3 checked · 0 P0/P1": "已检查 3 项 · 0 个 P0/P1",
    "Showing combined 7-day Score, Rating, Ready rate, and Pass rate; row badges show how each model's runs were actually routed.": "展示近 7 天的综合得分、评分、一次就绪率与通过率；行内标签展示各模型各次运行的实际路由方式。",
    "P0/P1 caught 9": "发现 P0/P1 9",
    "Auto-fixed 86%": "自动修复 86%",
    "Score 95": "得分 95",
    "Rating 4.82 /5": "评分 4.82 /5",
    "Ready 70%": "一次就绪 70%",
    "Pass 100%": "通过率 100%",
    "Runs 40": "运行 40",
    "Runs 2 · Collecting (1/3 scored)": "运行 2 · 收集中（已评分 1/3）",
  };
  for (const [en, zh] of Object.entries(patternPairs)) {
    assert.equal(ctx.linesT(en), zh, `PATTERNS "${en}"`);
  }

  // MIXED_HTML fragments
  const host = document.querySelector("#host");
  host.innerHTML = [
    '<span class="m-src"><b>8</b> P0/P1 · 3 fixed</span>',
    '<p class="m-h1">Workflow role <strong>Coding</strong> currently pins <strong data-no-i18n>model-alpha</strong>; row badges show how each model\'s runs were actually routed.</p>',
    '<p class="m-h2">Workflow role <strong>Review</strong> pins <strong data-no-i18n>gpt-5.2</strong>. Badges show each model\'s actual run routing; columns show Checks, P0/P1 caught, and Auto-fixed rate.</p>',
    '<p class="m-h3">Settings currently pin <strong data-no-i18n>model-alpha</strong>, <strong data-no-i18n>gpt-5.2</strong> to workflow roles; row badges show how each model\'s runs were actually routed.</p>',
    '<p class="m-h4">No model pinned for <strong>Design</strong>; row badges show how each model\'s runs were actually routed.</p>',
    '<span class="m-c1">Checks <b>14</b></span>',
    '<span class="m-c2">Score <b>95</b></span>',
  ].join("");

  ctx.linesTranslateTree(host);

  assert.equal(host.querySelector(".m-src").innerHTML, "<b>8</b> P0/P1 · 已修复 3");
  assert.equal(
    host.querySelector(".m-h1").innerHTML,
    '工作流角色 <strong>编码</strong> 当前已固定 <strong data-no-i18n="">model-alpha</strong>；行内标签展示各模型各次运行的实际路由方式。'
  );
  assert.equal(
    host.querySelector(".m-h2").innerHTML,
    '工作流角色 <strong>评审</strong> 已固定 <strong data-no-i18n="">gpt-5.2</strong>。标签展示各模型实际的运行路由；各列展示检查次数、发现 P0/P1 与自动修复率。'
  );
  assert.equal(
    host.querySelector(".m-h3").innerHTML,
    '当前设置已将 <strong data-no-i18n="">model-alpha</strong>, <strong data-no-i18n="">gpt-5.2</strong> 固定到工作流角色；行内标签展示各模型各次运行的实际路由方式。'
  );
  assert.equal(
    host.querySelector(".m-h4").innerHTML,
    '未为 <strong>设计</strong> 固定模型；行内标签展示各模型各次运行的实际路由方式。'
  );
  assert.equal(host.querySelector(".m-c1").innerHTML, "检查次数 <b>14</b>");
  assert.equal(host.querySelector(".m-c2").innerHTML, "得分 <b>95</b>");
});
