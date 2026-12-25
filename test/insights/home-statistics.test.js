"use strict";

require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const test = require("node:test");
const {
  homeStatistics,
  cachedHomeStatistics,
  homeWorkFacts,
  HOME_WORK,
  ISSUE_CATEGORIES,
  classifyCheckCategory,
  extractReviewFindings,
} = require("../../modules/insights/home-statistics.js");

const at = (day, hour = 12) => +new Date(2026, 11, day, hour);
const work = (id, day, fields = {}, facts = {}) => ({
  id, kind:"work", state:"done", startedAt:at(day) - 600000, endedAt:at(day), resolvedModel:"provider/model", ...fields, [HOME_WORK]:facts,
});
const line = (slug, stations, workflow) => ({ slug, stations, workflow });
const ask = (id, text) => ({ id, kind:"ask", state:"done", text, unsent:false });

test("Home periods count recorded finished and stopped work once, including the archive", () => {
  const original = work("original", 10, { detail:"works/source/work-1.md" });
  const state = {
    lines:[line("linked", [{ ...original, from:"source" }, work("stop", 10, { state:"error", endedAt:at(10) - 300000 })])],
    landed:[line("source", [original, work("older", 5, { resolvedModel:"MODEL" }), work("review", 10, { kind:"orch-review" }), work("running", 10, { state:"active" })])],
  };
  const { periods } = homeStatistics(state, null, at(10, 18));
  assert.equal(periods[1].done, 1);
  assert.equal(periods[1].stopped, 1);
  assert.equal(periods[1].typicalMs, 450000);
  assert.equal(periods[7].done, 2);
  assert.equal(periods[7].columns.length, 7);
  assert.equal(periods[7].columns.reduce((n, c) => n + c.count, 0), 2);
  assert.deepEqual(periods[7].models, [{ name:"model", count:2, durationMs:1200000 }]);
  assert.equal(periods[30].columns.length, 30);
});

test("Home recognises recorded workflow history, linked fixes and the step that was started automatically", () => {
  const definition = {
    workflow:{ name:"Coding", steps:[{ id:"build" }, { id:"review", isChecking:true }, { id:"fix", when:{ kind:"p0p1", step:"review" } }] },
  };
  const workflows = {
    get:id => id === "coding" ? definition : null,
    resolveStepHelpers:() => ({ skills:[{ name:"Prove it" }], secondOpinions:[{ name:"Code review" }] }),
  };
  definition.workflow.steps[1].secondOpinions = ["code-review"];
  const facts = (run, step, extra = {}) => ({ workflowId:step === "build" ? "coding" : "", run, step, ...extra });
  const steps = [
    work("build-1", 8, {}, facts(1, "build")),
    work("review-1", 8, {}, facts(1, "review", { review:{ p0:1, p1:0 }, automatic:true, skills:["Prove it"] })),
    work("fix-1", 9, {}, facts(1, "fix", { automatic:true })),
    work("build-2", 9, {}, facts(2, "build")),
    work("review-2", 10, { endedAt:at(10, 13) }, facts(2, "review", { review:{ p0:0, p1:2 }, automatic:true })),
    work("challenge", 10, { challenge:{ role:"brief", names:["A second look"] } }),
    work("pick-only", 10, { challenge:{ role:"feedback", names:["Unused"] } }),
  ];
  const state = { lines:[line("source", steps, { id:"coding", run:2, state:"waiting" })] };
  const { periods } = homeStatistics(state, workflows, at(10, 17));
  assert.deepEqual(periods[7].workflows, [{ id:"coding", name:"Coding", count:2 }]);
  assert.deepEqual(periods[7].skills.map(x => [x.name, x.count]), [["Prove it", 2]]);
  assert.deepEqual(periods[7].opinions.map(x => [x.name, x.count]), [["Code review", 2], ["A second look", 1]]);
  assert.deepEqual(periods[7].impact, { checked:2, serious:2, fixed:1, open:0, automatic:3 });
  assert.deepEqual(periods[1].impact, { checked:1, serious:1, fixed:0, open:0, automatic:1 });
  state.lines[0].workflow = { id:"coding", run:2, state:"done" };
  assert.equal(homeStatistics(state, workflows, at(10, 17)).periods[1].impact.open, 1);
});

test("Saved workflow verdict and automatic Ask facts come from the Work record", () => {
  const ask = { kind:"ask", id:"ask-1", via:"Workflow", workflow:{ run:2, step:"review", retry:1 }, skills:["Prove it"] };
  const step = { id:"work-1", kind:"work" };
  const facts = homeWorkFacts([ask, step], step, { review:"P0=0 P1=2 P2=1 P3=0", "workflow marker":'<!-- penecho: workflow="coding" -->' });
  assert.equal(facts.workflowId, "coding");
  assert.equal(facts.run, 2);
  assert.equal(facts.step, "review");
  assert.equal(facts.review.p1, 2);
  assert.equal(facts.automatic, true);
  assert.deepEqual(facts.skills, ["Prove it"]);
});

test("Midnight rolls Today over and the chart keeps seven distinct calendar days", () => {
  const yesterday = work("before", 9, { endedAt:at(10, 0) - 60000, resolvedModel:"" });
  const today = work("after", 10, { startedAt:at(10, 0), endedAt:at(10, 0) + 60000 });
  const state = { lines:[line("source", [yesterday, today])] };
  const { periods } = homeStatistics(state, null, at(10, 1));
  assert.equal(periods[1].done, 1);
  assert.equal(new Set(periods[7].columns.map(c => c.detail)).size, 7);
  assert.deepEqual(periods[7].columns.slice(-2).map(c => c.count), [1, 1]);
  assert.deepEqual(periods[7].models.map(x => x.name), ["model", ""]);
});

test("extractReviewFindings parses [P0]-[P3], ignores code fences and inline code, clips to 220 chars, and sorts by severity", () => {
  const longDetail = "A".repeat(260);
  const md = [
    "Summary of review:",
    "```markdown",
    "- [P0] Fake finding inside triple-backtick fence",
    "```",
    "~~~",
    "- [P1] Fake finding inside tilde fence",
    "~~~",
    "Mentioning `[P0]` in inline code is not a finding.",
    "- [P3] Minor nit on spacing",
    "1. **[P1] Null pointer when saving empty settings**",
    `- [P0][Security] Unauthenticated endpoint allows reset ${longDetail}`,
    "[P2]: Unused variable in helper",
    "- [P0] Database transaction missing rollback",
  ].join("\n");

  const findings = extractReviewFindings(md, 4);
  assert.equal(findings.length, 4);
  assert.deepEqual(findings.map(f => f.sev), ["P0", "P0", "P1", "P2"]);
  assert.match(findings[0].text, /^Unauthenticated endpoint allows reset/);
  assert.ok(findings[0].text.length <= 220);
  assert.equal(findings[1].text, "Database transaction missing rollback");
  assert.equal(findings[2].text, "Null pointer when saving empty settings");
  assert.equal(findings[3].text, "Unused variable in helper");
});

test("classifyCheckCategory enforces explicit P0/P1 tag override, challengerIds priority, and workflowId fallback", () => {
  assert.deepEqual(ISSUE_CATEGORIES.map(c => c.id), ["code", "ui", "data", "acceptance", "security"]);

  // code-review + acceptance-review on large-feature -> Code / Bug (never Acceptance or UI)
  assert.deepEqual(
    classifyCheckCategory({ challengerIds:["code-review", "acceptance-review"], workflowId:"large-feature" }),
    { id:"code", name:"Code / Bug" }
  );

  // Priority order: security > data > ui > code > acceptance
  assert.deepEqual(
    classifyCheckCategory({ challengerIds:["acceptance-review", "screen-walkthrough", "code-review"] }),
    { id:"ui", name:"UI / UX" }
  );
  assert.deepEqual(
    classifyCheckCategory({ challengerIds:["screen-walkthrough", "spreadsheet-audit"] }),
    { id:"data", name:"Data" }
  );
  assert.deepEqual(
    classifyCheckCategory({ challengerIds:["spreadsheet-audit", "security"] }),
    { id:"security", name:"Security" }
  );

  // Explicit [P0][Tag] / [P1][Tag] override beats challengerIds and workflowId
  assert.deepEqual(
    classifyCheckCategory({ challengerIds:["code-review"], workflowId:"coding", findingTags:["Security"] }),
    { id:"security", name:"Security" }
  );
  assert.deepEqual(
    classifyCheckCategory({ challengerIds:["screen-walkthrough"], workflowId:"ui-design", findingTags:["Data"] }),
    { id:"data", name:"Data" }
  );

  // workflowId fallback when no challengerIds match
  assert.deepEqual(classifyCheckCategory({ workflowId:"finance" }), { id:"data", name:"Data" });
  assert.deepEqual(classifyCheckCategory({ workflowId:"ui-design" }), { id:"ui", name:"UI / UX" });
  assert.deepEqual(classifyCheckCategory({ workflowId:"large-feature" }), { id:"code", name:"Code / Bug" });
  assert.deepEqual(classifyCheckCategory({ workflowId:"unknown-custom" }), { id:"acceptance", name:"Acceptance" });
});

test("workflowHelp computes 3/7/30d rollups, [P0]/[P1] finding extraction, status parity, and zero dead-end filters", () => {
  const largeDef = {
    workflow:{
      name:"Large feature",
      steps:[
        { id:"build" },
        { id:"review", isChecking:true, challengers:["code-review", "acceptance-review"] },
        { id:"fix", when:{ kind:"p0p1", step:"review" } },
      ],
    },
  };
  const uiDef = {
    workflow:{
      name:"UI design",
      steps:[
        { id:"design" },
        { id:"walk", isChecking:true, challengers:["screen-walkthrough"] },
        { id:"fix-ui", when:{ kind:"p0p1", step:"walk" } },
      ],
    },
  };
  const secDef = {
    workflow:{
      name:"Security check",
      steps:[
        { id:"audit", isChecking:true, challengers:["security"] },
      ],
    },
  };
  const workflows = {
    get:id => ({ "large-feature":largeDef, "ui-design":uiDef, "sec-wf":secDef }[id] || null),
    resolveStepHelpers:(_rec, step) => ({
      skills:[],
      secondOpinions:(step.challengers || []).map(id => ({
        id,
        name:{ "code-review":"Code review", "acceptance-review":"Acceptance review", "screen-walkthrough":"Screen walkthrough", security:"Security" }[id] || id,
      })),
    }),
  };

  // Build homeWorkFacts with real markdown review body
  const ask = { kind:"ask", id:"ask-1", via:"Workflow", workflow:{ run:1, step:"review" } };
  const reviewStep = { id:"review-1", kind:"work" };
  const extractedFacts = homeWorkFacts(
    [ask, reviewStep],
    reviewStep,
    { review:"P0=1 P1=1 P2=0 P3=0", "workflow marker":'<!-- penecho: workflow="large-feature" -->' },
    "- [P0] Race condition drops saved edits\n- [P1] Retry button stays disabled after timeout"
  );
  assert.equal(extractedFacts.findings.length, 2);
  assert.equal(extractedFacts.findings[0].sev, "P0");

  // Line 1: large-feature with code-review + acceptance-review -> fixed!
  const l1 = {
    slug:"feat-auth",
    title:"Auth refactor",
    workflow:{ id:"large-feature", run:1, state:"done" },
    stations:[
      work("b1", 10, { endedAt:at(10, 9), agent:"claude", resolvedModel:"claude-opus-4-6" }, { workflowId:"large-feature", run:1, step:"build" }),
      work("review-1", 10, { endedAt:at(10, 10), agent:"codex", resolvedModel:"gpt-5.2" }, extractedFacts),
      work("fix-1", 10, { endedAt:at(10, 11), agent:"claude", resolvedModel:"claude-opus-4-6" }, { workflowId:"large-feature", run:1, step:"fix", automatic:true }),
    ],
  };

  // Line 2: ui-design serious issue still in progress (run not closed)
  const l2 = {
    slug:"mobile-nav",
    title:"Mobile nav",
    workflow:{ id:"ui-design", run:1, state:"waiting" },
    stations:[
      work("walk-1", 9, { endedAt:at(9, 14), agent:"gemini", resolvedModel:"gemini-3-pro" }, {
        workflowId:"ui-design", run:1, step:"walk", review:{ p0:0, p1:2, p2:1, p3:0 }, automatic:true,
        findings:[{ sev:"P1", text:"Overflow on 375px viewport" }],
      }),
    ],
  };

  // Line 3: ui-design serious issue left open (run closed without fix)
  const l3 = {
    slug:"settings-drawer",
    title:"Settings drawer",
    workflow:{ id:"ui-design", run:1, state:"done" },
    stations:[
      work("walk-2", 8, { endedAt:at(8, 12), agent:"gemini", resolvedModel:"gemini-3-pro" }, {
        workflowId:"ui-design", run:1, step:"walk", review:{ p0:0, p1:1, p2:0, p3:0 },
        findings:[{ sev:"P1", text:"Focus ring missing on close button" }],
      }),
    ],
  };

  // Line 4: clean review (p0=0, p1=0, p2=1)
  const l4 = {
    slug:"clean-change",
    title:"Clean change",
    workflow:{ id:"large-feature", run:1, state:"done" },
    stations:[
      work("rev-clean", 10, { endedAt:at(10, 12), agent:"codex", resolvedModel:"gpt-5.2" }, {
        workflowId:"large-feature", run:1, step:"review", review:{ p0:0, p1:0, p2:1, p3:0 },
        findings:[{ sev:"P2", text:"Rename helper variable" }],
      }),
    ],
  };

  // Line 5: 55 extra newer checks + 1 oldest Security check (day 2) to verify zero dead-end filters on 30d
  const bulkStations = [
    work("sec-oldest", 2, { endedAt:at(2, 10), agent:"claude", resolvedModel:"claude-opus-4-6" }, {
      workflowId:"sec-wf", run:1, step:"audit", review:{ p0:1, p1:0, p2:0, p3:0 },
      findings:[{ sev:"P0", text:"Open redirect in callback URL" }],
    }),
  ];
  for (let i = 1; i <= 55; i++) {
    bulkStations.push(work(`bulk-${i}`, 6, { endedAt:at(6, 1) + i * 1000, agent:"codex", resolvedModel:"gpt-5.2" }, {
      workflowId:"large-feature", run:i + 10, step:"review", review:{ p0:0, p1:0, p2:0, p3:0 },
    }));
  }
  const l5 = { slug:"bulk-line", title:"Bulk checks", workflow:{ id:"sec-wf", run:100, state:"done" }, stations:bulkStations };

  const res = homeStatistics({ lines:[l1, l2, l3, l4, l5] }, workflows, at(10, 18));
  assert.deepEqual(Object.keys(res.periods).map(Number).sort((a, b) => a - b), [1, 3, 7, 30]);

  // 3-day window covers days 8, 9, 10 (l1, l2, l3, l4)
  const wh3 = res.periods[3].workflowHelp;
  assert.equal(wh3.checked, 4);
  assert.equal(wh3.seriousJobs, 3);
  assert.equal(wh3.fixedJobs, 1);
  assert.equal(wh3.inProgressJobs, 1);
  assert.equal(wh3.openJobs, 1);
  assert.equal(wh3.p0, 1);
  assert.equal(wh3.p1, 4);
  assert.equal(wh3.p2, 2);
  assert.equal(wh3.firstVerdictAt, at(2, 10));

  // Verify 1-for-1 status parity on recentJobs
  assert.equal(wh3.recentJobs.filter(j => j.status === "fixed").length, wh3.fixedJobs);
  assert.equal(wh3.recentJobs.filter(j => j.status === "open").length, wh3.openJobs);
  assert.equal(wh3.recentJobs.filter(j => j.status === "in_progress").length, wh3.inProgressJobs);
  assert.equal(wh3.recentJobs.filter(j => j.status === "clean").length, 1);

  const authJob = wh3.recentJobs.find(j => j.slug === "feat-auth");
  assert.equal(authJob.categoryId, "code");
  assert.equal(authJob.categoryName, "Code / Bug");
  assert.deepEqual(authJob.challengerIds, ["code-review", "acceptance-review"]);
  assert.equal(authJob.status, "fixed");
  assert.equal(authJob.fixed, true);
  assert.equal(authJob.open, false);
  assert.equal(authJob.findings[0].text, "Race condition drops saved edits");

  const openJob = wh3.recentJobs.find(j => j.slug === "settings-drawer");
  assert.equal(openJob.status, "open");
  assert.equal(openJob.open, true);
  assert.equal(openJob.fixed, false);

  // Zero dead-end filters on 30-day window (> 50 jobs): oldest Security job must be preserved in recentJobs
  const wh30 = res.periods[30].workflowHelp;
  assert.ok(wh30.recentJobs.length <= 50);
  for (const cat of wh30.categories.filter(c => c.jobs > 0)) {
    assert.ok(wh30.recentJobs.some(j => j.categoryId === cat.id), `category ${cat.id} missing from recentJobs`);
  }
  for (const chl of wh30.challengers.filter(c => c.jobs > 0)) {
    assert.ok(wh30.recentJobs.some(j => j.challengerIds.includes(chl.id)), `challenger ${chl.id} missing from recentJobs`);
  }
  for (const wf of wh30.workflows.filter(w => w.jobs > 0)) {
    assert.ok(wh30.recentJobs.some(j => j.workflowId === wf.id), `workflow ${wf.id} missing from recentJobs`);
  }
});

test("modelsByRole computes Bayesian score, ready/pass rates, pinned roles, and Review reviewer metrics across 3/7/30 days", () => {
  const def = {
    workflow:{
      name:"Coding",
      steps:[
        { id:"build" },
        { id:"review", isChecking:true, challengers:["code-review"] },
        { id:"fix", when:{ kind:"p0p1", step:"review" } },
      ],
    },
  };
  const workflows = {
    get:id => id === "coding" ? def : null,
    getRoles:() => ({ coding:["preset-opus"], review:["preset-gpt"] }),
    resolveStepHelpers:() => ({ skills:[], secondOpinions:[{ id:"code-review", name:"Code review" }] }),
  };
  const fakeService = {
    presets:{
      list:() => ({
        presets:[
          { id:"preset-opus", agent:"claude", model:"claude-opus-4-6", effort:"high", name:"Opus" },
          { id:"preset-gpt", agent:"codex", model:"gpt-5.2", effort:"medium", name:"GPT" },
        ],
      }),
    },
  };

  const stations = [
    // 4 scored coding runs for claude-opus-4-6 (2 ready, 1 caveats, 1 fix via numeric fallback < 3.5)
    // Method 7.0 (M15): the person's next Asks give c1 y 1 (new request, kept), c2 and c3 y 0.5 (fell short, kept); c4 has none.
    ask("q1", "Build the export panel for the reports page"),
    work("c1", 10, { agent:"claude", resolvedModel:"anthropic/claude-opus-4-6", effort:"high", jobKind:"build", orchScore:4.8, review:{ verdict:"ready" } }),
    ask("q2", "Now add an export button to the same panel"),
    work("c2", 9, { agent:"claude", resolvedModel:"claude-opus-4-6", effort:"high", jobKind:"build", orchScore:4.6 }), // fallback -> ready
    ask("q3", "still broken, the export button does nothing"),
    work("c3", 8, { agent:"claude", resolvedModel:"claude-opus-4-6", effort:"high", jobKind:"build", orchScore:4.0 }), // fallback -> caveats
    ask("q4", "that's wrong, it should export CSV and not JSON"),
    work("c4", 5, { agent:"claude", resolvedModel:"claude-opus-4-6", effort:"high", jobKind:"build", orchScore:3.0 }), // fallback -> fix (outside 3d, inside 7d)
    // Only 2 scored runs for deepseek -> unranked (Collecting)
    work("d1", 10, { agent:"opencode", resolvedModel:"deepseek-r1", effort:"medium", jobKind:"build", orchScore:4.5 }),
    work("d2", 9, { agent:"opencode", resolvedModel:"deepseek-r1", effort:"medium", jobKind:"build", orchScore:4.2 }),
    // Built-in penecho runner must be excluded
    work("p1", 10, { agent:"penecho", resolvedModel:"penecho-internal", jobKind:"build", orchScore:5.0 }),
    // Reviewer checks by gpt-5.2 (0 scored work runs, 2 review checks, 1 serious fixed, 1 clean)
    work("rev-1", 10, { endedAt:at(10, 10), agent:"codex", resolvedModel:"gpt-5.2", effort:"medium" }, { workflowId:"coding", run:1, step:"review", review:{ p0:1, p1:1, p2:0, p3:0 } }),
    work("fix-1", 10, { endedAt:at(10, 11), agent:"claude", resolvedModel:"claude-opus-4-6", effort:"high" }, { workflowId:"coding", run:1, step:"fix" }),
    work("rev-2", 9, { endedAt:at(9, 10), agent:"codex", resolvedModel:"gpt-5.2", effort:"medium" }, { workflowId:"coding", run:2, step:"review", review:{ p0:0, p1:0, p2:1, p3:0 } }),
  ];

  const state = { lines:[{ slug:"main-line", title:"Main", workflow:{ id:"coding", run:2, state:"done" }, stations }] };
  const res = homeStatistics(state, workflows, at(10, 18), { service:fakeService });

  assert.deepEqual(res.configuredRoles.Coding, ["claude-opus-4-6"]);
  assert.deepEqual(res.configuredRoles.Review, ["gpt-5.2"]);

  // 3-day Coding: claude-opus-4-6 has 3 runs the person reacted to (c1, c2, c3); reviewer verdicts: 2 ready, 3 pass
  const coding3 = res.periods[3].modelsByRole.Coding;
  assert.equal(coding3.some(r => r.runner === "penecho"), false);
  const opus3 = coding3.find(r => r.model === "claude-opus-4-6");
  assert.ok(opus3);
  assert.equal(opus3.pinned, true);
  assert.deepEqual(opus3.pinnedRoles, ["Coding"]);
  assert.equal(opus3.readyRate, 67);
  assert.equal(opus3.passRate, 100);
  // Your Experience Rate: 3 reactions is under 10, so Collecting with no score; ranked only from 30.
  assert.deepEqual([opus3.method, opus3.scored, opus3.expN, opus3.status, opus3.ranked, opus3.score, opus3.low, opus3.high, opus3.fellShort, opus3.kept, opus3.moved],
    ["7.0", 3, 3, "insufficient", false, null, null, null, 2, 3, 0]);
  assert.equal("rating" in opus3, false, "no 1-5 reviewer rating any more");

  const ds3 = coding3.find(r => r.model === "deepseek-r1");
  assert.ok(ds3);
  assert.equal(ds3.ranked, false);
  assert.equal(ds3.scored, 0, "reviewer scores alone are not the person's reaction");

  // 7-day Coding includes c4 (3.0 -> fix): 2/4 ready (50%), 3/4 pass (75%); c4 has no next Ask, so still 3 reactions.
  const opus7 = res.periods[7].modelsByRole.Coding.find(r => r.model === "claude-opus-4-6");
  assert.equal(opus7.scored, 3);
  assert.equal(opus7.readyRate, 50);
  assert.equal(opus7.passRate, 75);

  // Review role in 3/7/30d ranks gpt-5.2 via reviewChecks >= 1 even with scored === 0
  for (const days of [3, 7, 30]) {
    const revRow = res.periods[days].modelsByRole.Review.find(r => r.model === "gpt-5.2");
    assert.ok(revRow, `gpt-5.2 missing on Review in ${days}d`);
    assert.equal(revRow.ranked, true);
    assert.equal(revRow.pinned, true);
    assert.equal(revRow.reviewChecks, 2);
    assert.equal(revRow.issuesCaught, 2);
    assert.equal(revRow.seriousCatches, 1);
    assert.equal(revRow.fixedCatches, 1);
    assert.equal(revRow.fixRate, 100);
  }
});

test("HTTP POST /visits and GET /home-statistics persist visits outside docsPath without triggering service.changed", async t => {
  fs.mkdirSync(os.tmpdir(), { recursive:true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-home-http-"));
  const prevBrowser = process.env.PENECHO_BROWSER_FILE;
  process.env.PENECHO_BROWSER_FILE = path.join(dir, "browser.json");
  t.after(() => {
    if (prevBrowser === undefined) delete process.env.PENECHO_BROWSER_FILE;
    else process.env.PENECHO_BROWSER_FILE = prevBrowser;
    fs.rmSync(dir, { recursive:true, force:true });
  });

  const { createProjectLines } = require("../../modules/lines/http.js");
  const { createAgents } = require("../../modules/agents/agents.js");
  const lines = createProjectLines({
    directory:dir,
    agents:createAgents({ env:{ PATH:"" } }),
    serviceOptions:{ autoWatch:false },
    authorizeRead:() => null,
    authorizeWrite:() => null,
    isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => {
      let s = "";
      req.on("data", d => { s += d; }).on("end", () => {
        try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
      });
    }),
    send:(res, code, data) => {
      res.writeHead(code, { "content-type":"application/json" });
      res.end(JSON.stringify(data));
    },
  });
  t.after(() => lines.close());

  const { service, handle } = lines;
  const docsPath = path.join(dir, "project-docs");
  const project = service.store.create({ name:"HomeStats", docsPath });

  // Create a task with a real PenEcho Line + review Work detail file containing [P0]/[P1] findings
  const F = require("../../modules/projects/format.js");
  const slug = "fix-checkout-rounding";
  const workDir = path.join(docsPath, "works", slug);
  fs.mkdirSync(workDir, { recursive:true });
  const nowIso = new Date().toISOString();
  const detailMd = [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 1",
    "who: @codex",
    `started at: ${nowIso}`,
    `ended at: ${nowIso}`,
    "resolved model: gpt-5.2",
    "workflow marker: <!-- penecho: workflow=\"coding\" -->",
    "workflow run: 1",
    "workflow step: review",
    "review: P0=1 P1=1 P2=0 P3=0",
    "---",
    "",
    "# Work 1: Fix checkout rounding",
    "",
    "## Result",
    "",
    "- [P0] Rounding drops cents on multi-currency invoices",
    "- [P1] Tax total diverges from subtotal sum",
    "",
    "Review: P0=1 P1=1 P2=0 P3=0",
  ].join("\n");
  fs.writeFileSync(path.join(workDir, "work-1.md"), detailMd);

  const ask = F.askStep({ words:"Fix checkout rounding", via:F.WORKFLOW_VIA });
  const wStep = F.workStep({ kind:"work", who:"codex", done:true, took:"1m" });
  F.closeStep(wStep, { slug, took:"1m", summary:"Review finished", hasDetail:true });
  wStep.id = "work-1";
  const lineMd = F.setFront(
    F.initialLine({ title:"Fix checkout rounding", id:"P-1", status:"done", who:"codex", steps:[ask, wStep] }),
    { workflow:"coding", "workflow run":"1", "workflow state":"done" }
  );
  fs.mkdirSync(path.join(docsPath, "lines"), { recursive:true });
  fs.writeFileSync(path.join(docsPath, "lines", `${slug}.md`), lineMd);
  service.changed(project);

  const call = async (method, urlPath, body) => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const req = Readable.from(payload ? [payload] : []);
    req.method = method;
    req.url = urlPath;
    req.headers = { "content-type":"application/json" };
    let status = 0, raw = "";
    const res = {
      writeHead(code) { status = code; },
      end(chunk) { raw += chunk || ""; },
    };
    const ok = await handle(req, res, new URL(`http://127.0.0.1${urlPath}`));
    assert.equal(ok, true, `${method} ${urlPath} must be handled`);
    return { status, body:raw ? JSON.parse(raw) : null };
  };

  // Warm home-statistics first (populates WeakMap cache)
  const initial = await call("GET", `/api/lines/projects/${project.id}/home-statistics`);
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body.visits, {});
  assert.deepEqual(Object.keys(initial.body.periods).map(Number).sort((a, b) => a - b), [1, 3, 7, 30]);
  assert.ok(initial.body.configuredRoles);

  // Spy on service.changed to prove POST /visits NEVER triggers rescan/changed
  let changedCalls = 0;
  const origChanged = service.changed.bind(service);
  service.changed = (...args) => { changedCalls++; return origChanged(...args); };

  const revBefore = service.cachedState(project).state.rev;
  const visitTs = Date.now() - 500;
  const postRes = await call("POST", `/api/lines/projects/${project.id}/visits`, {
    visits:{ [slug]:visitTs },
    seed:{ "earlier-task":visitTs - 5000 },
  });
  assert.equal(postRes.status, 200);
  assert.equal(postRes.body.ok, true);
  assert.equal(postRes.body.visits[slug], visitTs);
  assert.equal(postRes.body.visits["earlier-task"], visitTs - 5000);
  assert.equal(changedCalls, 0, "POST /visits must NEVER call service.changed(project)");
  assert.equal(service.cachedState(project).state.rev, revBefore);

  // Confirm SQLite file is in state directory, NEVER inside docsPath
  assert.equal(fs.existsSync(path.join(dir, "home-metrics.sqlite")), true);
  assert.equal(fs.existsSync(path.join(docsPath, "home-metrics.sqlite")), false);

  // Subsequent GET /home-statistics must immediately return fresh visits (never stale from cache)
  const after = await call("GET", `/api/lines/projects/${project.id}/home-statistics`);
  assert.equal(after.status, 200);
  assert.equal(after.body.visits[slug], visitTs);
  assert.equal(after.body.visits["earlier-task"], visitTs - 5000);

  // Confirm review findings were extracted from work-1.md during normal station build
  const wh7 = after.body.periods[7].workflowHelp;
  assert.equal(wh7.checked, 1);
  assert.equal(wh7.p0, 1);
  assert.equal(wh7.p1, 1);
  assert.equal(wh7.recentJobs[0].findings.length, 2);
  assert.equal(wh7.recentJobs[0].findings[0].text, "Rounding drops cents on multi-currency invoices");
});

test("modelsByRole aggregates across non-demo projects via homeMetricsDb and excludes example projects", t => {
  fs.mkdirSync(os.tmpdir(), { recursive:true });
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-home-multi-"));
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));
  const { createHomeMetricsDb } = require("../../modules/insights/home-metrics-db.js");
  const db = createHomeMetricsDb({ directory:stateDir });
  t.after(() => db.close());

  const pA = { id:"proj-a", name:"Alpha" };
  const pB = { id:"proj-b", name:"Beta" };
  const pDemo = { id:"proj-demo", name:"Demo", example:true };

  // Method 7.0 (M15) ranks from 30 reactions: 20 marked Works in proj-a and 10 in proj-b (one marked bad).
  const marked = (prefix, n, bad = -1) => Array.from({ length:n }, (_, i) => [ask(`${prefix}q${i + 1}`, `Fix report ${i + 1} on the dashboard`),
    work(`${prefix}${i + 1}`, 10 - (i % 3), { agent:"claude", resolvedModel:"claude-opus-4-6", effort:"high", jobKind:"build", orchScore:4.8, rating:i === bad ? "bad" : "good" })]).flat();
  const stateA = { rev:"rev-a1", lines:[line("a-line", marked("a", 20))] };
  const stateB = { rev:"rev-b1", lines:[line("b-line", marked("b", 10, 0))] };
  const stateDemo = {
    rev:"rev-d1",
    lines:[line("demo-line", [
      work("d1", 10, { agent:"codex", resolvedModel:"demo-only-model", effort:"high", jobKind:"build", orchScore:5.0 }),
      work("d2", 9, { agent:"codex", resolvedModel:"demo-only-model", effort:"high", jobKind:"build", orchScore:5.0 }),
      work("d3", 8, { agent:"codex", resolvedModel:"demo-only-model", effort:"high", jobKind:"build", orchScore:5.0 }),
    ])],
  };
  const stateMap = new Map([["proj-a", stateA], ["proj-b", stateB], ["proj-demo", stateDemo]]);
  const fakeService = {
    store:{ projects:[pA, pB, pDemo] },
    stateOf:p => stateMap.get(p.id),
    states:new Map([["proj-a", { state:stateA }], ["proj-b", { state:stateB }], ["proj-demo", { state:stateDemo }]]),
  };

  // Together proj-a (20) + proj-b (10) = 30 reactions -> rated and ranked, through the database. Demo project excluded.
  const res = cachedHomeStatistics(stateA, null, at(10, 18), { project:pA, service:fakeService, homeMetricsDb:db });
  const coding7 = res.periods[7].modelsByRole.Coding;
  const opus = coding7.find(r => r.model === "claude-opus-4-6");
  assert.ok(opus);
  assert.equal(opus.runs, 30);
  assert.equal(opus.scored, 30);
  assert.deepEqual([opus.status, opus.ranked, opus.rank, opus.topGroup, opus.fellShort], ["rated", true, 1, true, 1]);
  assert.ok(opus.low < opus.score && opus.score < opus.high && opus.score > 90, JSON.stringify(opus));
  assert.equal(coding7.some(r => r.model === "demo-only-model"), false);
});

test("modelsByRole merges multiple runners and efforts for the same model into a single row per role", () => {
  const def = {
    workflow:{
      name:"Coding",
      steps:[
        { id:"build", role:"coding" },
        { id:"review", role:"review", isChecking:true, challengers:["code-review"] },
        { id:"fix", role:"coding", when:{ kind:"p0p1", step:"review" } },
      ],
    },
  };
  const workflows = {
    get:id => id === "coding" ? def : null,
    resolveStepHelpers:() => ({ skills:[], secondOpinions:[{ id:"code-review", name:"Code review" }] }),
  };

  const stations = [
    // Same model claude-opus-5-5 across 3 efforts and 2 runners -> MUST become ONE Coding row
    work("m1", 10, { agent:"claude", resolvedModel:"anthropic/claude-opus-5-5", effort:"high", jobKind:"build", orchScore:4.9, review:{ verdict:"ready" } }),
    work("m2", 10, { agent:"claude", resolvedModel:"claude-opus-5-5", effort:"high", jobKind:"build", orchScore:4.7, review:{ verdict:"ready" } }),
    work("m3", 9, { agent:"opencode", resolvedModel:"claude-opus-5-5", effort:"medium", jobKind:"build", orchScore:4.0, review:{ verdict:"caveats" } }),
    work("m4", 9, { agent:"claude", resolvedModel:"claude-opus-5-5", effort:"low", jobKind:"build", orchScore:3.2, review:{ verdict:"fix" } }),
    // Same reviewer model gpt-5.2 across 2 runners/efforts -> MUST become ONE Review row
    work("rv1", 10, { endedAt:at(10, 10), agent:"codex", resolvedModel:"gpt-5.2", effort:"high" }, { workflowId:"coding", run:1, step:"review", review:{ p0:1, p1:0, p2:0, p3:0 } }),
    work("fx1", 10, { endedAt:at(10, 11), agent:"claude", resolvedModel:"claude-opus-5-5", effort:"high" }, { workflowId:"coding", run:1, step:"fix" }),
    work("rv2", 9, { endedAt:at(9, 10), agent:"opencode", resolvedModel:"gpt-5.2", effort:"medium" }, { workflowId:"coding", run:2, step:"review", review:{ p0:0, p1:2, p2:0, p3:0 } }),
    work("rv3", 9, { endedAt:at(9, 11), agent:"codex", resolvedModel:"gpt-5.2", effort:"high" }, { workflowId:"coding", run:3, step:"review", review:{ p0:0, p1:0, p2:0, p3:0 } }),
  ];

  const state = { lines:[{ slug:"merge-test", title:"Merge", workflow:{ id:"coding", run:3, state:"done" }, stations }] };
  const res = homeStatistics(state, workflows, at(10, 18));

  const codingRows = res.periods[7].modelsByRole.Coding.filter(r => r.model === "claude-opus-5-5");
  assert.equal(codingRows.length, 1);
  const opus = codingRows[0];
  assert.equal(opus.key, "claude-opus-5-5");
  assert.equal(opus.runner, "claude"); // 4 claude vs 1 opencode
  assert.equal(opus.effort, "high"); // 3 high vs 1 medium, 1 low
  assert.equal(opus.runs, 5); // m1..m4 + fx1
  // Method 7.0 (M15): no Ask or mark from the person after these Works, so no Experience Rate evidence yet.
  assert.equal(opus.scored, 0);
  assert.equal(opus.ranked, false);
  assert.equal(opus.readyRate, 50); // 2/4
  assert.equal(opus.passRate, 75); // 3/4

  const reviewRows = res.periods[7].modelsByRole.Review.filter(r => r.model === "gpt-5.2");
  assert.equal(reviewRows.length, 1);
  const rev = reviewRows[0];
  assert.equal(rev.key, "gpt-5.2");
  assert.equal(rev.runner, "codex"); // 2 codex vs 1 opencode
  assert.equal(rev.effort, "high"); // 2 high vs 1 medium
  assert.equal(rev.runs, 3);
  assert.equal(rev.reviewChecks, 3);
  assert.equal(rev.issuesCaught, 3); // 1 P0 + 2 P1
  assert.equal(rev.seriousCatches, 2);
  assert.equal(rev.fixedCatches, 1);
  assert.equal(rev.fixRate, 50);

  // All roles must also deduplicate each model to a single row
  const allOpus = res.periods[7].modelsByRole["All roles"].filter(r => r.model === "claude-opus-5-5");
  const allGpt = res.periods[7].modelsByRole["All roles"].filter(r => r.model === "gpt-5.2");
  assert.equal(allOpus.length, 1);
  assert.equal(allGpt.length, 1);
});

test("modelsByRole route (workflow, autopilot, mixed, manual) reflects each Run's own record even when Settings pins differ", () => {
  // Verify homeWorkFacts captures autopilot, autopilotCategory, and autoPick from frontmatter & asks.
  const autoAsk = { kind:"ask", id:"ask-auto", autoPick:true };
  const autoStep = { id:"w-auto-facts", kind:"work" };
  const autoFacts = homeWorkFacts([autoAsk, autoStep], autoStep, {
    autopilot:"chosen",
    "autopilot category":"Build",
  });
  assert.equal(autoFacts.autopilot, "chosen");
  assert.equal(autoFacts.autopilotCategory, "build");
  assert.equal(autoFacts.autoPick, true);

  const def = {
    workflow:{
      name:"Coding",
      steps:[{ id:"build", role:"coding" }],
    },
  };
  // Settings pins ONLY manual-model (NOT wf-model or auto-model) to prove route comes from Run records, not pins!
  const workflows = {
    get:id => id === "coding" ? def : null,
    getRoles:() => ({ coding:["preset-manual"] }),
  };
  const project = { id:"proj-route", name:"RouteTest" };

  // 1) wf-model: unpinned in Settings, ran via workflow step -> route: "workflow"
  const wfWork = work("w-wf", 10, { agent:"claude", resolvedModel:"wf-model", effort:"high" }, {
    workflowId:"coding", run:1, step:"build", autopilot:"", autopilotCategory:"", autoPick:false,
  });
  // 2) auto-model: unpinned, ran via autopilot frontmatter + autoPick -> route: "autopilot"
  const autoWork1 = work("w-auto-1", 10, { agent:"codex", resolvedModel:"auto-model", effort:"medium" }, autoFacts);
  // 3) orch-auto-model: ran via orchestrator record.kindSource === "autopilot" & delegated line -> route: "autopilot"
  const autoWork2 = work("w-auto-2", 10, { agent:"codex", resolvedModel:"orch-auto-model", effort:"medium" }, {});
  // 4) manual-model: PINNED in Settings, ran manually on a plain Task -> route: "manual" (NOT "workflow"!)
  const manualWork = work("w-manual", 10, { agent:"gemini", resolvedModel:"manual-model", effort:"high", jobKind:"build" }, {});
  // 5) mixed-model: 1 workflow run + 1 autopilot run -> route: "mixed"
  const mixWf = work("w-mix-1", 10, { agent:"claude", resolvedModel:"mixed-model", effort:"high" }, {
    workflowId:"coding", run:2, step:"build",
  });
  const mixAuto = work("w-mix-2", 9, { agent:"claude", resolvedModel:"mixed-model", effort:"high" }, {
    autopilot:"keywords", autopilotCategory:"build", autoPick:true,
  });

  const lWf = { slug:"l-wf", title:"WF", workflow:{ id:"coding", run:2, state:"done" }, stations:[wfWork, mixWf] };
  const lPlain = { slug:"l-plain", title:"Plain", stations:[autoWork1, manualWork, mixAuto] };
  const lSub = { slug:"l-sub", title:"Subtask", orchestratedBySlug:"parent-line", stations:[autoWork2] };
  const state = { lines:[lWf, lPlain, lSub] };

  const fakeService = {
    presets:{
      list:() => ({ presets:[{ id:"preset-manual", agent:"gemini", model:"manual-model", effort:"high" }] }),
    },
    orchestrator:{
      history:() => [
        { l:lWf, s:wfWork, r:null, model:"wf-model", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lPlain, s:autoWork1, r:null, model:"auto-model", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lSub, s:autoWork2, r:{ kindSource:"autopilot", picked:"preset-x" }, model:"orch-auto-model", kind:"build", scope:"standard", trivial:false, isReview:false },
        { l:lPlain, s:manualWork, r:{ score:4.7 }, model:"manual-model", kind:"build", scope:"standard", trivial:false, isReview:false },
        { l:lWf, s:mixWf, r:null, model:"mixed-model", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lPlain, s:mixAuto, r:null, model:"mixed-model", kind:"", scope:"standard", trivial:false, isReview:false },
      ],
    },
  };

  const res = homeStatistics(state, workflows, at(10, 18), { project, service:fakeService });
  const coding = res.periods[7].modelsByRole.Coding;
  const byModel = m => coding.find(r => r.model === m);

  assert.equal(byModel("wf-model").route, "workflow");
  assert.equal(byModel("wf-model").workflowRuns, 1);
  assert.equal(byModel("wf-model").autopilotRuns, 0);
  assert.equal(byModel("wf-model").manualRuns, 0);
  assert.equal(byModel("wf-model").pinned, false);

  assert.equal(byModel("auto-model").route, "autopilot");
  assert.equal(byModel("auto-model").autopilotRuns, 1);
  assert.equal(byModel("auto-model").workflowRuns, 0);
  assert.equal(byModel("auto-model").manualRuns, 0);

  assert.equal(byModel("orch-auto-model").route, "autopilot");
  assert.equal(byModel("orch-auto-model").autopilotRuns, 1);

  assert.equal(byModel("manual-model").route, "manual");
  assert.equal(byModel("manual-model").manualRuns, 1);
  assert.equal(byModel("manual-model").workflowRuns, 0);
  assert.equal(byModel("manual-model").autopilotRuns, 0);
  assert.equal(byModel("manual-model").pinned, true);
  assert.deepEqual(byModel("manual-model").pinnedRoles, ["Coding"]);

  assert.equal(byModel("mixed-model").route, "mixed");
  assert.equal(byModel("mixed-model").workflowRuns, 1);
  assert.equal(byModel("mixed-model").autopilotRuns, 1);
  assert.equal(byModel("mixed-model").manualRuns, 0);
});

test("orchestrator path counts workflow-step Runs with empty w.kind under their workflow step role (easy-coding, planning, design, challenger)", () => {
  const smallBugDef = {
    workflow:{
      name:"Small bug fix",
      steps:[
        { id:"plan-step", role:"planning" },
        { id:"fix-step", role:"easy-coding" },
        { id:"mock-step", role:"design" },
        { id:"challenge-step", role:"challenger" },
      ],
    },
  };
  const workflows = {
    get:id => id === "small-bug-fix" ? smallBugDef : null,
  };
  const project = { id:"proj-wf-roles", name:"WfRoles" };

  // Step 1 carries workflow marker; subsequent steps inherit workflowId via run.id in collect().
  const sPlan = work("w-plan", 10, { agent:"claude", resolvedModel:"planner-m", effort:"high", orchScore:4.8 }, { workflowId:"small-bug-fix", run:1, step:"plan-step" });
  const sEasy = work("w-easy", 10, { agent:"codex", resolvedModel:"coder-m", effort:"medium", orchScore:4.7 }, { workflowId:"", run:1, step:"fix-step" });
  const sDesign = work("w-design", 10, { agent:"gemini", resolvedModel:"designer-m", effort:"high", orchScore:4.6 }, { workflowId:"", run:1, step:"mock-step" });
  const sChallenge = work("w-challenge", 10, { agent:"codex", resolvedModel:"challenger-m", effort:"high", orchScore:4.5 }, { workflowId:"", run:1, step:"challenge-step" });
  // Removed-workflow step -> falls back to WORKFLOW_FALLBACK_ROLE["ui-design"] => "Design"
  const sRemovedWf = work("w-removed", 10, { agent:"gemini", resolvedModel:"fallback-designer", effort:"medium", orchScore:4.4 }, { workflowId:"ui-design", run:1, step:"deleted-step" });
  // Non-workflow autopilot run with empty w.kind -> falls back to autopilotCategory => "Research"
  const sAutoResearch = work("w-auto-res", 10, { agent:"claude", resolvedModel:"researcher-m", effort:"high", orchScore:4.9 }, { autopilot:"chosen", autopilotCategory:"research", autoPick:true });

  const lBug = { slug:"bug-42", title:"Fix bug 42", workflow:{ id:"small-bug-fix", run:1, state:"done" }, stations:[sPlan, sEasy, sDesign, sChallenge] };
  const lOldWf = { slug:"old-ui", title:"Old UI", workflow:{ id:"ui-design", run:1, state:"done" }, stations:[sRemovedWf] };
  const lRes = { slug:"res-1", title:"Research", stations:[sAutoResearch] };
  const state = { lines:[lBug, lOldWf, lRes] };

  const fakeService = {
    orchestrator:{
      // ALL entries intentionally have empty w.kind ("") to prove stepRole / autopilotCategory / workflow fallback work!
      history:() => [
        { l:lBug, s:sPlan, r:{ score:4.8 }, model:"planner-m", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lBug, s:sEasy, r:{ score:4.7 }, model:"coder-m", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lBug, s:sDesign, r:{ score:4.6 }, model:"designer-m", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lBug, s:sChallenge, r:{ score:4.5 }, model:"challenger-m", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lOldWf, s:sRemovedWf, r:{ score:4.4 }, model:"fallback-designer", kind:"", scope:"standard", trivial:false, isReview:false },
        { l:lRes, s:sAutoResearch, r:{ score:4.9 }, model:"researcher-m", kind:"", scope:"standard", trivial:false, isReview:false },
      ],
    },
  };

  const res = homeStatistics(state, workflows, at(10, 18), { project, service:fakeService });
  const mbr = res.periods[7].modelsByRole;

  assert.equal(mbr.Planning.some(r => r.model === "planner-m" && r.route === "workflow"), true);
  assert.equal(mbr.Coding.some(r => r.model === "coder-m" && r.route === "workflow"), true);
  assert.equal(mbr.Design.some(r => r.model === "designer-m" && r.route === "workflow"), true);
  assert.equal(mbr.Design.some(r => r.model === "fallback-designer" && r.route === "workflow"), true);
  assert.equal(mbr.Review.some(r => r.model === "challenger-m" && r.route === "workflow"), true);
  assert.equal(mbr.Research.some(r => r.model === "researcher-m" && r.route === "autopilot"), true);
});

test("cachedHomeStatistics reads saved feedback labels in standalone fallback and invalidates cache + project_sync_meta when labels change without state.rev changing", t => {
  const { createHomeMetricsDb } = require("../../modules/insights/home-metrics-db.js");
  const { askHash, cleanAskText } = require("../../modules/ratings/next-ask-label.js");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-home-labels-"));
  t.after(() => fs.rmSync(tmp, { recursive:true, force:true }));
  const db = createHomeMetricsDb({ directory:tmp });
  t.after(() => db.close());

  const project = { id:"proj-home-labels", name:"HomeLabels" };
  const sibling = { id:"proj-home-sibling", name:"Sibling" };
  const brokenText = "still broken, redo it";
  const brokenHash = askHash(cleanAskText(brokenText));
  const okHash = askHash(cleanAskText("ok"));

  const linesA = [];
  for (let i = 0; i < 12; i++) {
    linesA.push({
      slug:`feat-${i}`,
      title:`Feature ${i}`,
      stations:[
        ask(`a${i}-1`, `Implement module ${i}`),
        work(`w${i}`, 10, { agent:"codex", resolvedModel:"gpt-6.2-sol", effort:"xhigh", jobKind:"build" }),
        ask(`a${i}-2`, brokenText),
      ],
    });
  }
  linesA.push({
    slug:"feat-12",
    title:"Feature 12",
    stations:[
      ask("a12-1", "Implement module 12"),
      work("w12", 10, { agent:"codex", resolvedModel:"gpt-6.2-sol", effort:"xhigh", jobKind:"build" }),
      ask("a12-2", "ok"),
    ],
  });
  const stateA = { rev:"home-rev-fixed", lines:linesA };
  const stateB = {
    rev:"sibling-rev-fixed",
    lines:[{
      slug:"sib-0",
      title:"Sibling 0",
      stations:[
        ask("sb-1", "Implement sibling helper"),
        work("wb0", 10, { agent:"codex", resolvedModel:"gpt-6.2-sol", effort:"xhigh", jobKind:"build" }),
        ask("sb-2", "ok"),
      ],
    }],
  };

  for (let i = 0; i < 12; i++) {
    assert.equal(db.setWorkFeedbackLabel({
      projectId:project.id, slug:`feat-${i}`, workId:`w${i}`, askHash:brokenHash,
      label:"N", source:"model", model:"reader-1", labeledAt:at(10, 12),
    }), true);
  }

  const fakeService = {
    store:{ projects:[project, sibling] },
    states:new Map([[project.id, { state:stateA }], [sibling.id, { state:stateB }]]),
    stateOf:p => (p.id === project.id ? stateA : stateB),
  };

  // Initial call uses standalone fallback (no orchestrator attached) with persisted labels -> score 100, not 0.
  const res1 = cachedHomeStatistics(stateA, null, at(10, 18), { project, service:fakeService, homeMetricsDb:db });
  const row1 = res1.periods[7].modelsByRole.Coding.find(r => r.model === "gpt-6.2-sol");
  assert.ok(row1);
  assert.equal(row1.expN, 12);
  assert.equal(row1.status, "rated", "12 feedback Runs: Rated locally (5+)");
  assert.equal(row1.ranked, true);
  assert.equal(row1.score, 100);
  assert.equal(row1.fellShort, 0);

  // Updating 6 labels from "N" to "C" without changing state.rev invalidates WeakMap cache and project_sync_meta.
  for (let i = 0; i < 6; i++) {
    assert.equal(db.setWorkFeedbackLabel({
      projectId:project.id, slug:`feat-${i}`, workId:`w${i}`, askHash:brokenHash,
      label:"C", source:"model", model:"reader-1", labeledAt:at(10, 12),
    }), true);
  }
  const res2 = cachedHomeStatistics(stateA, null, at(10, 18), { project, service:fakeService, homeMetricsDb:db });
  const row2 = res2.periods[7].modelsByRole.Coding.find(r => r.model === "gpt-6.2-sol");
  assert.equal(row2.expN, 12);
  assert.equal(row2.score, 50);
  assert.equal(row2.fellShort, 6);

  // Adding a label on the current project AND on a sibling project without changing any state.rev invalidates and resyncs both.
  assert.equal(db.setWorkFeedbackLabel({
    projectId:project.id, slug:"feat-12", workId:"w12", askHash:okHash,
    label:"N", source:"model", model:"reader-1", labeledAt:at(10, 13),
  }), true);
  assert.equal(db.setWorkFeedbackLabel({
    projectId:sibling.id, slug:"sib-0", workId:"wb0", askHash:okHash,
    label:"N", source:"model", model:"reader-1", labeledAt:at(10, 13),
  }), true);
  const res3 = cachedHomeStatistics(stateA, null, at(10, 18), { project, service:fakeService, homeMetricsDb:db });
  const row3 = res3.periods[7].modelsByRole.Coding.find(r => r.model === "gpt-6.2-sol");
  assert.equal(row3.expN, 14);
});

test("modelsByRole: 5 feedback Runs make a model Rated (ranked, with a score) on this computer; 4 stay Collecting with no number", () => {
  const stations = [];
  const addRuns = (model, count, day) => {
    for (let i = 0; i < count; i++) {
      stations.push(ask(`a-${model}-${i}`, i === 0 ? `Build the ${model} panel` : `Now add part ${i} to ${model}`));
      stations.push(work(`w-${model}-${i}`, day, { agent:"codex", resolvedModel:model, effort:"high", jobKind:"build", startedAt:at(day, 8 + i) - 600000, endedAt:at(day, 8 + i) }));
    }
    stations.push(ask(`a-${model}-end`, `Next, document ${model}`));
  };
  addRuns("five-model", 5, 9);
  addRuns("four-model", 4, 10);
  const res = homeStatistics({ lines:[{ slug:"threshold", title:"Threshold", stations }] }, null, at(10, 18));
  const rows = res.periods[7].modelsByRole["All roles"];
  const five = rows.find(r => r.model === "five-model"), four = rows.find(r => r.model === "four-model");
  assert.ok(five && four, rows.map(r => r.model).join(","));
  assert.equal(five.expN, 5);
  assert.deepEqual([five.status, five.ranked, Number.isFinite(five.score)], ["rated", true, true]);
  assert.equal(four.expN, 4);
  assert.deepEqual([four.status, four.ranked, four.score], ["insufficient", false, null]);
});

test("a serious finding the fix step declined counts as declined on Home, not as fixed", () => {
  const def = { workflow:{ name:"Coding", steps:[{ id:"build" }, { id:"review", role:"review" }, { id:"fix", when:{ kind:"p0p1", step:"review" } }] } };
  const workflows = { get:id => id === "coding" ? def : null, resolveStepHelpers:() => ({ skills:[], secondOpinions:[] }) };
  const review = "- [P1] **The total ignores the discount.** `checkout/bag.js` Ten percent off still shows the full price.\n- [P1] **The tabs are missing on a phone.** `menu/tabs.js`";
  const facts = (step, text, front = {}) => ({ ...homeWorkFacts([], {}, { "workflow run":"1", "workflow step":step, ...front }, text), workflowId:"coding" });
  const run = (slug, report) => ({ slug, title:slug, workflow:{ id:"coding", run:1, state:"done" }, stations:[
    work("b", 10, { endedAt:at(10, 8) }, facts("build", "Built.")),
    work("r", 10, { endedAt:at(10, 9) }, facts("review", review, { review:"P0=0 P1=2 P2=0 P3=0" })),
    work("f", 10, { endedAt:at(10, 10) }, facts("fix", report)),
  ] });
  const res = homeStatistics({ lines:[
    run("all-fixed", "Both findings are fixed. No P1 finding was declined."),
    run("one-declined", "- Fixed: the tabs show at 375 px.\n- **The total ignores the discount.** Declined: the discount is taken off on the server, as the page says."),
  ] }, workflows, at(10, 12)).periods[7].workflowHelp;
  const status = Object.fromEntries(res.recentJobs.map(j => [j.slug, j.status]));
  assert.deepEqual(status, { "all-fixed":"fixed", "one-declined":"declined" });
  assert.deepEqual([res.seriousJobs, res.fixedJobs, res.openJobs, res.inProgressJobs], [2, 1, 0, 0]);
});

test("Home statistics reuse the same revision across state objects, but refresh on a new revision", () => {
  const opts = { project:{ id:"p" }, service:{} };
  const state = { rev:"r1", lines:[], landed:[], backlog:[] };
  const get = s => cachedHomeStatistics(s, null, at(12), opts).periods;
  const periods = get(state);
  assert.equal(get({ ...state }), periods);
  assert.notEqual(get({ ...state, rev:"r2" }), periods);
});
