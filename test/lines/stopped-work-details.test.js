"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");
const { parseHTML } = require("../helpers/dom.js");
const F = require("../../modules/projects/format.js");
const { workOutputs } = require("../../modules/projects/work-outputs.js");
const { Service } = require("../../modules/lines/service.js");

const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-stopped-work-details-")));
test.after(() => fs.rmSync(tempRoot, { recursive:true, force:true }));
const writeFile = (file, text = "x") => { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); };

function loadLineUi({ line, files = [], docs = {}, rows = [], extra = "" } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><aside id="lpPanel" hidden></aside></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
    window.Element.prototype.focus ||= function focus() { document.__focused = this; };
  }
  document.adoptedStyleSheets = [];
  const docCalls = [], activityCalls = [];
  const proj = {
    id:"p1", name:"PenEcho", code:true, trunk:"main",
    lines:[line], landed:[], backlog:[], notes:[], pictures:[], files,
    vault:{ path:"/docs" },
  };
  const ctx = vm.createContext({
    window, document, URLSearchParams, URL, setTimeout, clearTimeout,
    fileUrl:(p, rel) => `/files/${rel}`,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    HOSTED:null, EMBED:null, navigationTransition:0,
    navigator:{ platform:"MacIntel" }, location:{ hash:"", search:"" }, innerWidth:1440, innerHeight:900,
    CSSStyleSheet:class { replaceSync() {} },
    MutationObserver:class { observe() {} disconnect() {} },
    history:{ replaceState() {}, pushState() {} },
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    matchMedia:() => ({ matches:false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame:fn => fn(), cancelAnimationFrame() {},
    CSS:{ escape:s => String(s) },
    fetch:async () => ({ ok:true, status:200, json:async () => ({}) }),
    can:() => true, homeShape:() => "code", embedCanvas:() => ({}), embedShown() {},
    highlightSource:text => String(text), toast() {}, syncComposer() {}, renderPathPreview() {}, railSettingsHTML:() => "", projectsToggleHTML:() => "",
    orchSettings:() => ({ reviewer:"auto", reviewers:[] }),
  });
  ctx.globalThis = ctx;
  for (const name of ["core", "markdown", "state", "panorama", "composer", "pages", "desk", "line", "hosted"]) {
    vm.runInContext(require("../helpers/source.js").source(`apps/web/lines/${name}.js`), ctx, { filename:name });
  }
  ctx.__proj = proj;
  ctx.__docs = docs;
  ctx.__rows = rows;
  ctx.__docCalls = docCalls;
  ctx.__activityCalls = activityCalls;
  vm.runInContext(`
    refreshAfterChange = refreshChrome = renderRail = renderSwitcher = scrollToItem = scrollToLatest = syncHash = go = () => {};
    pollActivity = async () => {};
    loadState = async () => false; loadProjects = async () => [];
    docById = id => __docs[id] || null;
    loadDoc = async (p, id) => { __docCalls.push(id); return __docs[id] || null; };
    api = async url => {
      if (String(url).includes('/activity')) {
        __activityCalls.push(url);
        return { rows:__rows, seq:__rows.length, running:false, started:0, now:'', nows:{}, reviews:{} };
      }
      return { files:[] };
    };
    S.cur = "p1"; S.data.p1 = __proj; S.route = { view:"line", line:${JSON.stringify(line.id)} };
    S.agents = [
      { id:"antigravity", name:"Antigravity", available:true, runs:true, opens:true },
      { id:"claude", name:"Claude Code", available:true, runs:true, opens:true },
      { id:"codex", name:"Codex", available:true, runs:true, opens:true },
    ];
    if (__rows.length) {
      const a = activityOf(__proj, lineById(__proj, ${JSON.stringify(line.id)}));
      for (const r of __rows) a.rows.set(r.i, r);
      a.seq = __rows.length;
      a.loaded = true;
    }
    this.__S = S; this.__ACT = ACT;
    ${extra}
  `, ctx);
  return {
    ctx, document, proj, docCalls, activityCalls,
    S:ctx.__S, ACT:ctx.__ACT,
    run:code => vm.runInContext(code, ctx),
  };
}

test("workOutputs discovers deliverables written or edited in How it was done for a stopped Work with empty Result", () => {
  const docs = path.join(tempRoot, "how-outputs");
  const code = path.join(tempRoot, "how-code");
  const page1 = path.join(docs, "files/demo/design-1.html");
  const page2 = path.join(docs, "files/demo/design-2.html");
  const readPage = path.join(docs, "files/demo/old-read.html");
  const failedPage = path.join(docs, "files/demo/failed.html");
  const report = path.join(docs, "files/demo/summary.md");
  const codeFile = path.join(code, "src/app.js");
  writeFile(page1, "<!doctype html><title>Design One</title>");
  writeFile(page2, "<!doctype html><title>Design Two</title>");
  writeFile(readPage, "<!doctype html><title>Old Read</title>");
  writeFile(failedPage, "<!doctype html><title>Failed Page</title>");
  writeFile(report, "# Summary");
  writeFile(codeFile, "console.log(1);");

  const how = [
    `- Read \`${readPage}\``,
    `- Wrote \`${page1}\``,
    `- Edited \`${page2}\``,
    `- Wrote \`${report}\``,
    `- Wrote \`${failedPage}\` (failed)`,
    `- Edited \`${codeFile}\``,
    "- Ran `node --test test/demo.test.js`",
  ].join("\n");

  const made = workOutputs({
    detail:"works/demo/work-1.md",
    result:F.resultOf(""),
    how,
    docs,
    codeRoots:[code],
    self:"demo",
    exists:rel => fs.existsSync(path.join(docs, rel)),
    isFile:file => { try { return fs.statSync(file).isFile(); } catch { return false; } },
    isLine:slug => slug === "demo",
  });

  assert.deepEqual(
    made.outputs.map(o => [o.kind, o.path, o.title]),
    [
      ["page", "files/demo/design-1.html", "Design One"],
      ["page", "files/demo/design-2.html", "Design Two"],
      ["document", "files/demo/summary.md", ""],
    ],
  );
});

test("stopWork records duration, committed Git changes, and surfaces deliverables made before stopping", async () => {
  const root = path.join(tempRoot, "stop-service");
  const docs = path.join(root, "docs");
  const code = path.join(root, "code");
  const stateDir = path.join(root, "state");
  fs.mkdirSync(docs, { recursive:true });
  fs.mkdirSync(code, { recursive:true });
  fs.mkdirSync(stateDir, { recursive:true });

  const git = (...args) => execFileSync("git", args, { cwd:code, encoding:"utf8" }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFile(path.join(code, "app.js"), "const a = 1;\n");
  git("add", ".");
  git("commit", "-m", "initial");
  const fromHead = git("rev-parse", "HEAD");

  const service = new Service({
    directory:stateDir,
    autoWatch:false,
    agents:{
      available:() => [{ id:"claude", name:"Claude Code", available:true, runs:true }],
      get:id => ({ id, name:"Claude Code", available:true, runs:true }),
      list:() => [{ id:"claude", name:"Claude Code", available:true, runs:true }],
      nameOf:() => "Claude Code",
      hasResumeSession:() => false,
    },
  });
  try {
    const project = service.store.create({ name:"Demo", docsPath:docs, codePaths:[code] });
    const slug = "stop-keeps-work";
    const started = Date.now() - 5 * 60000;
    const designFile = path.join(docs, "files", slug, "design-a.html");
    writeFile(path.join(docs, "lines", `${slug}.md`), [
      "---",
      "id: PE-999",
      "status: working",
      "who: \"@claude\"",
      "created: 2026-12-11 04:00",
      "---",
      "",
      "# Stop keeps work",
      "",
      "## Ask · 2026-12-11 04:00",
      "",
      "Commit the fix and make a design.",
      "",
      "## [ ] Work 1 · @claude",
      "",
    ].join("\n"));
    writeFile(path.join(docs, "works", slug, "work-1.md"), [
      "---",
      `line: ../../lines/${slug}.md`,
      "step: Work 1",
      "who: \"@claude\"",
      "started: 2026-12-11 04:00",
      `started at: ${new Date(started).toISOString()}`,
      "launch id: launch-1",
      "---",
      "",
      "# Work 1: Stop keeps work",
      "",
      "## Now",
      "",
      "Working",
      "",
    ].join("\n"));

    // Simulate work done before user clicks Stop: a commit + a design HTML file + activity rows.
    writeFile(path.join(code, "app.js"), "const a = 1;\nconst b = 2;\nconst c = 3;\n");
    git("add", "app.js");
    git("commit", "-m", "add b and c");
    writeFile(designFile, "<!doctype html><title>Design A</title><body>Hello</body>");
    service.activity.add(project, slug, { kind:"tool", step:"work-1", verb:"Edited", target:path.join(code, "app.js"), state:"done" });
    service.activity.add(project, slug, { kind:"tool", step:"work-1", verb:"Wrote", target:designFile, state:"done" });

    const fakeRun = {
      stepId:"work-1",
      agent:"claude",
      launchId:"launch-1",
      started,
      workdir:code,
      head:fromHead,
      said:"",
      stopping:false,
      stop:() => {},
    };
    service.runs.set(service.key(project, slug), fakeRun);
    service.stopHeldAndWait = async (_p, _s, held) => {
      for (const r of held) {
        r.stopping = true;
        service.runs.delete(service.key(project, slug));
      }
    };

    await service.stopWork(project, slug);

    const saved = fs.readFileSync(path.join(docs, "works", slug, "work-1.md"), "utf8");
    const parsed = F.splitFront(saved);
    assert.ok(parsed.front.took, "stopped work-1.md records elapsed duration in took");
    assert.match(String(parsed.front.changes || ""), /^\+2 -0 1$/, "stopped work-1.md records committed git diff summary");
    assert.match(F.sectionText(saved, "Changes"), /`app\.js`/, "stopped work-1.md records ## Changes section");
    assert.match(F.sectionText(saved, "How it was done"), /design-a\.html/, "stopped work-1.md records ## How it was done");

    const line = service.lineFrom(project, { slug, doc:F.parseLine(service.readDoc(project, slug)) });
    const w1 = line.stations.find(s => s.id === "work-1");
    assert.ok(w1.diff && w1.diff.add === 2 && w1.diff.files === 1, "station exposes committed diff");
    assert.ok((w1.outputs || []).some(o => o.path === `files/${slug}/design-a.html`), "station exposes design HTML created before stopping");
  } finally {
    service.close();
  }
});

test("Line Detail page shows structured work already done on a stopped Work (from activity rows and from work-N.md fallback)", () => {
  const slug = "stopped-detail-feed";
  const tStart = Date.parse("2026-12-11T04:36:00.000Z");
  const tEnd = Date.parse("2026-12-11T05:08:00.000Z");
  const work = {
    id:"work-1", index:1, kind:"work", label:"Work 1",
    state:"off", off:"stopped", stopWhy:"stopped",
    agent:"antigravity", startedAt:tStart, endedAt:tEnd,
    detail:`works/${slug}/work-1.md`, out:"",
    diff:{ add:120, del:14, files:3 },
    pictures:[], outputs:[],
  };
  const line = {
    id:slug, slug, title:"Redesign page", status:"stopped",
    workdir:"/code/app", branch:"1.5.2", topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Commit and make 3 designs", when:"2026-12-11 04:36", files:[], pictures:[] },
      work,
    ],
  };

  // Case 1: With live/saved activity rows (plan, changed files, checks, intermediate narration).
  const rows = [
    { i:1, kind:"start", step:"work-1", agent:"antigravity", at:tStart },
    { i:2, kind:"tool", step:"work-1", verb:"Read", target:"/code/app/apps/web/lines/line.js", state:"done" },
    { i:3, kind:"tool", step:"work-1", verb:"Updated its plan", todos:[
      { text:"Commit existing Option B code", status:"completed" },
      { text:"Create 3 HTML design prototypes", status:"completed" },
      { text:"Run final Playwright verification", status:"in_progress" },
    ], state:"done" },
    { i:4, kind:"tool", step:"work-1", verb:"Edited", target:"/code/app/apps/web/lines/line.js", state:"done" },
    { i:5, kind:"tool", step:"work-1", verb:"Wrote", target:"/docs/files/stopped-detail-feed/design-1.html", state:"done" },
    { i:6, kind:"tool", step:"work-1", verb:"Ran", code:true, target:"node --test test/lines/line-detail-redesign.test.js", output:"pass 42\nfail 0", state:"done" },
    { i:7, kind:"say", step:"work-1", text:"Committed Option B and wrote the first design prototype; verifying the remaining screenshots now." },
  ];
  const ui1 = loadLineUi({ line, rows });
  ui1.document.getElementById("view").innerHTML = ui1.ctx.lineHTML(ui1.proj, ui1.S.route);
  ui1.ctx.paintLineLifecycle(ui1.proj, line);

  const stopNode = ui1.document.querySelector("#lpTasks .ln-stop");
  assert.ok(stopNode, "stopped node rendered");
  const detailBox = stopNode.querySelector(".ln-stopped-detail");
  assert.ok(detailBox, "stopped node shows work-already-done detail section");
  assert.match(detailBox.textContent, /Committed Option B and wrote the first design prototype/, "shows last agent progress narration");
  assert.match(detailBox.textContent, /2\/3/, "shows plan progress");
  assert.equal(detailBox.querySelector(".spin"), null, "stopped Work plan items do not show a live spinner");
  assert.match(detailBox.textContent, /line\.js/, "shows edited file");
  assert.match(detailBox.textContent, /design-1\.html/, "shows created file");
  assert.match(detailBox.textContent, /Checks|Test/, "shows checks run");
  const openStepsBtn = detailBox.querySelector("[data-act='line-work'][data-tab='steps']");
  assert.ok(openStepsBtn, "provides a direct button to open the full Steps tab");
  assert.match(openStepsBtn.textContent, /5 steps|all 5 steps/i, "shows total tool step count");

  // Case 2: Fallback from work-1.md (## Changes + ## How it was done) when no activity rows are loaded.
  const workMd = [
    "---",
    "step: Work 1",
    "stop why: stopped",
    "---",
    "",
    "## Stopped",
    "",
    "Stopped by you",
    "",
    "## Changes",
    "",
    "On branch `1.5.2`: +120 −14 in 3 files.",
    "",
    "- `apps/web/lines/line.js` +90 −10",
    "- `apps/web/lines/line.css` +30 −4",
    "",
    "## How it was done",
    "",
    "- Read `/code/app/apps/web/lines/line.js`",
    "- Edited `/code/app/apps/web/lines/line.js`",
    "- Wrote `/docs/files/stopped-detail-feed/design-1.html`",
    "- Ran `node --test test/lines/line-detail-redesign.test.js`",
    "- Ran `npm run check:lines` (failed)",
  ].join("\n");
  const ui2 = loadLineUi({ line, docs:{ [`works/${slug}/work-1.md`]:{ path:`works/${slug}/work-1.md`, md:workMd } } });
  ui2.document.getElementById("view").innerHTML = ui2.ctx.lineHTML(ui2.proj, ui2.S.route);
  ui2.ctx.paintLineLifecycle(ui2.proj, line);

  const fallbackBox = ui2.document.querySelector("#lpTasks .ln-stop .ln-stopped-detail");
  assert.ok(fallbackBox, "fallback detail renders from work-1.md when activity rows are absent");
  assert.match(fallbackBox.textContent, /line\.js/, "shows changed files from work-1.md");
  assert.match(fallbackBox.textContent, /design-1\.html/, "shows written file from work-1.md");
  assert.match(fallbackBox.textContent, /5 steps|all 5 steps/i, "shows step count parsed from How it was done");
  assert.match(fallbackBox.textContent, /Issues|check:lines/i, "surfaces failed command from How it was done");
});

test("earlier stopped Work followed by a newer Ask (passed:true) still shows its already-done work and outputs on the Line page", () => {
  const slug = "passed-stopped-work";
  const t1 = Date.parse("2026-12-11T04:36:00.000Z");
  const t1End = Date.parse("2026-12-11T05:08:00.000Z");
  const t2 = Date.parse("2026-12-11T05:09:00.000Z");
  const files = [
    { path:`files/${slug}/design-2.html`, mtime:t1 + 20 * 60000, size:1000, kind:"page", title:"Design 2" },
  ];
  const line = {
    id:slug, slug, title:"Passed stopped", status:"done", workdir:"/code/app", topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Make designs", when:"2026-12-11 04:36", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"off", off:"stopped", stopWhy:"stopped", passed:true, reviewed:false, agent:"antigravity", startedAt:t1, endedAt:t1End, detail:`works/${slug}/work-1.md`, out:"", files:[], pictures:[] },
      { id:"ask-2", index:2, kind:"ask", state:"done", text:"Implement design 2", when:"2026-12-11 05:09", files:[], pictures:[] },
      { id:"work-2", index:3, kind:"work", label:"Work 2", state:"done", reviewed:false, agent:"antigravity", startedAt:t2, endedAt:t2 + 60000, out:"Implemented Design 2.", files:[], pictures:[] },
    ],
  };
  const work1Md = "## Stopped\n\nStopped by you\n\n## How it was done\n\n- Edited `/code/app/apps/web/lines/line.js`\n- Wrote `/docs/files/passed-stopped-work/design-2.html`\n";
  const ui = loadLineUi({ line, files, docs:{ [`works/${slug}/work-1.md`]:{ path:`works/${slug}/work-1.md`, md:work1Md } } });
  ui.document.getElementById("view").innerHTML = ui.ctx.lineHTML(ui.proj, ui.S.route);
  ui.ctx.paintLineLifecycle(ui.proj, line);

  const ask1Card = ui.document.querySelector("#lt-task-ask-1");
  assert.ok(ask1Card, "earlier task rendered");
  assert.ok(ask1Card.querySelector(".ln-stopped-detail"), "passed stopped Work still shows work-already-done details");
  assert.match(ask1Card.querySelector(".ln-stopped-detail").textContent, /line\.js/);
  assert.ok(ask1Card.querySelector("[data-path='files/passed-stopped-work/design-2.html']"), "passed stopped Work still shows its created design page");
  assert.equal(ask1Card.querySelector(".ln-stop.is-need"), null, "passed stopped Work does not show urgent needs-attention styling");
});

test("stopped workflow step shows work already done in detail", () => {
  const slug = "stopped-wf-step";
  const tStart = Date.parse("2026-12-11T04:00:00.000Z");
  const line = {
    id:slug, slug, title:"Workflow stopped", status:"stopped", workdir:"/code/app", topicPath:`lines/${slug}.md`,
    workflow:{
      id:"coding", name:"Coding task", state:"stopped",
      steps:[
        { id:"build", name:"Build", state:"stopped", workId:"work-1", agent:"claude", agentId:"claude" },
        { id:"review", name:"Review", state:"next", agent:"codex", agentId:"codex" },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Fix bug", when:"2026-12-11 04:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"off", off:"stopped", stopWhy:"stopped", agent:"claude", startedAt:tStart, endedAt:tStart + 60000, detail:`works/${slug}/work-1.md`, out:"", pictures:[] },
    ],
  };
  const rows = [
    { i:1, kind:"start", step:"work-1", agent:"claude", at:tStart },
    { i:2, kind:"tool", step:"work-1", verb:"Edited", target:"/code/app/src/fix.js", state:"done" },
    { i:3, kind:"tool", step:"work-1", verb:"Ran", code:true, target:"node --test test/fix.test.js", output:"pass 3\nfail 0", state:"done" },
  ];
  const ui = loadLineUi({ line, rows });
  ui.document.getElementById("view").innerHTML = ui.ctx.lineHTML(ui.proj, ui.S.route);
  ui.ctx.paintLineLifecycle(ui.proj, line);

  const stepRow = ui.document.querySelector("#lpTasks .wf-step-row[data-wf-step='build']");
  assert.ok(stepRow, "stopped workflow step rendered");
  const detailBox = stepRow.querySelector(".ln-stopped-detail");
  assert.ok(detailBox, "stopped workflow step shows work already done");
  assert.match(detailBox.textContent, /fix\.js/);
  assert.match(detailBox.textContent, /2 steps/i);
});

test("Work Details panel shows work already done on Result tab, step count from work-N.md fallback, and opens Steps via data-tab", async () => {
  const slug = "stopped-panel";
  const work = {
    id:"work-1", index:1, kind:"work", label:"Work 1",
    state:"off", off:"stopped", stopWhy:"stopped",
    agent:"antigravity", detail:`works/${slug}/work-1.md`, out:"",
    pictures:[], outputs:[],
  };
  const line = {
    id:slug, slug, title:"Panel test", status:"stopped", workdir:"/code/app", topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Do work", when:"2026-12-11 04:00", files:[], pictures:[] },
      work,
    ],
  };
  const workMd = [
    "---",
    "step: Work 1",
    "stop why: stopped",
    "---",
    "",
    "## Stopped",
    "",
    "Stopped by you",
    "",
    "## How it was done",
    "",
    "- Read `/code/app/apps/web/lines/line.js`",
    "- Edited `/code/app/apps/web/lines/line.js`",
    "- Ran `npm run check:lines`",
  ].join("\n");

  const ui = loadLineUi({ line, docs:{ [`works/${slug}/work-1.md`]:{ path:`works/${slug}/work-1.md`, md:workMd } } });
  const html = ui.run(`resultHTML(project(), lineById(project(), "${slug}"), lineById(project(), "${slug}").stations[1], docById("works/${slug}/work-1.md"))`);
  assert.match(html, /You stopped it/, "keeps recovery card");
  assert.doesNotMatch(html, /Stopped before it started/, "does not say stopped before it started when steps exist");
  assert.match(html, /ln-stopped-detail/, "renders work-already-done detail on Result tab");
  assert.match(html, /line\.js/, "lists edited file on Result tab");
  assert.match(html, /data-act="panel-htab"[^>]*data-tab="steps"/, "includes button to switch directly to Steps tab");
  assert.match(html, /3 steps/i, "shows count of steps done");

  // Open via data-act="line-work" with data-tab="steps" and confirm Steps tab is active and badge count shows 3.
  ui.document.getElementById("view").innerHTML = ui.ctx.lineHTML(ui.proj, ui.S.route);
  const trigger = ui.document.createElement("button");
  trigger.dataset.act = "line-work";
  trigger.dataset.line = slug;
  trigger.dataset.step = "work-1";
  trigger.dataset.tab = "steps";
  ui.ACT["line-work"](trigger);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(ui.document.querySelector("#lppHTab-steps")?.getAttribute("aria-selected"), "true", "opens directly on Steps tab when data-tab='steps'");
  assert.equal(ui.document.querySelector("#lppStepN")?.textContent, "3", "Steps badge falls back to counting How it was done entries");
  assert.ok(ui.document.querySelector("#lppRows .at-brief"), "Steps pane shows structured brief even from work-N.md fallback");
});

test("a Work stopped before doing anything shows no empty work-done box and still says Stopped before it started in panel", () => {
  const slug = "stopped-empty";
  const work = {
    id:"work-1", index:1, kind:"work", label:"Work 1",
    state:"off", off:"stopped", stopWhy:"stopped",
    agent:"antigravity", detail:`works/${slug}/work-1.md`, out:"",
    pictures:[], outputs:[],
  };
  const line = {
    id:slug, slug, title:"Empty stop", status:"stopped", workdir:"/code/app", topicPath:`lines/${slug}.md`,
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Do work", when:"2026-12-11 04:00", files:[], pictures:[] },
      work,
    ],
  };
  const ui = loadLineUi({ line, docs:{ [`works/${slug}/work-1.md`]:{ path:`works/${slug}/work-1.md`, md:"## Stopped\n\nStopped by you\n" } } });
  ui.document.getElementById("view").innerHTML = ui.ctx.lineHTML(ui.proj, ui.S.route);
  ui.ctx.paintLineLifecycle(ui.proj, line);

  assert.equal(ui.document.querySelector("#lpTasks .ln-stopped-detail"), null, "no empty work-done box when nothing was done");
  assert.ok(ui.docCalls.includes(`works/${slug}/work-1.md`), "loadTaskDocs loads stopped work-1.md");
  assert.ok(ui.activityCalls.length >= 1, "paintLineLifecycle loads activity once for a stopped work");

  const panelHtml = ui.run(`resultHTML(project(), lineById(project(), "${slug}"), lineById(project(), "${slug}").stations[1], { md:"" })`);
  assert.doesNotMatch(panelHtml, /ln-stopped-detail/, "no empty work-done box in panel when nothing was done");
});
