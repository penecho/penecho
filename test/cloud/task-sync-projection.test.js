"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test, after } = require("node:test");

const LINE_STATUS = require("../../packages/shared/line-status.js");
const F = require("../../modules/projects/format.js");
const CA = require("../../modules/projects/computer-asks.js");
const { Service } = require("../../modules/lines/service.js");
const { scopeOf, scopeOfAsync, syncScope, syncScopeAsync } = require("../../modules/cloud/sync-scope.js");
const { cloudView, cloudViewAsync, viewFor } = require("../../modules/cloud/cloud-view.js");
const { summaryOf, lineSummary, lastWorkOf } = require("../../modules/cloud/summary.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-task-sync-proj-")));
const closing = [];
after(async () => {
  for (const close of closing.reverse()) await close();
  fs.rmSync(temp, { recursive:true, force:true });
});

const fakeAgents = {
  available:() => [{ id:"claude", name:"Claude", available:true, runs:true }],
  list:() => [{ id:"claude", name:"Claude", available:true, runs:true }],
  get:() => ({ id:"claude", name:"Claude", available:true, runs:true }),
  has:() => true,
  defaultId:() => "claude",
  nameOf:id => id || "claude",
  command:() => null,
};

let projCount = 0;
function makeProject(name) {
  const n = ++projCount;
  const label = name || `Proj-${n}`;
  const root = path.join(temp, `case-${n}`);
  const directory = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  const codePath = path.join(root, "code");
  fs.mkdirSync(directory, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  fs.mkdirSync(codePath, { recursive:true });
  const service = new Service({ directory, agents:fakeAgents, autoWatch:false });
  closing.push(() => service.close());
  const project = service.store.create({ name:label, docsPath, codePaths:[codePath] });
  const write = (rel, content) => {
    const full = path.join(docsPath, rel);
    fs.mkdirSync(path.dirname(full), { recursive:true });
    fs.writeFileSync(full, content);
    return full;
  };
  const read = rel => fs.readFileSync(path.join(docsPath, rel));
  return { root, docsPath, codePath, service, project, write, read };
}

function loadPagesRailHidden() {
  const pagesSrc = require("../helpers/source.js").source("apps/web/lines/pages.js");
  const snippet = pagesSrc.match(/const RAIL_NOT_WORK[\s\S]*?function railLineHidden[\s\S]*?\n\}/)?.[0];
  assert.ok(snippet, "pages.js defines RAIL_NOT_WORK and railLineHidden");
  const ctx = vm.createContext({ LINE_STATUS });
  vm.runInContext(`${snippet}\nthis.railLineHidden = railLineHidden;`, ctx);
  return ctx.railLineHidden;
}

function loadProjection() {
  const proj = require("../../modules/projects/task-sync-projection.js");
  const scope = require("../../modules/cloud/sync-scope.js");
  return { ...proj, scopeTaskForSync:scope.taskForSync };
}

function makeLine(slug, overrides = {}) {
  return {
    id:slug,
    slug,
    code:`PE-${slug}`,
    title:`Title ${slug}`,
    topicPath:`lines/${slug}.md`,
    status:"working",
    archived:false,
    closed:false,
    landed:false,
    running:false,
    asking:null,
    questions:[],
    stations:[],
    pictures:[],
    ask:{ text:"Do it", when:"2026-12-18 09:00", who:"you", via:"", files:[], later:[] },
    result:{ text:"", files:[] },
    createdAt:Date.parse("2026-12-18T09:00:00Z"),
    updatedAt:Date.parse("2026-12-18T09:00:00Z"),
    lastActivityAt:Date.parse("2026-12-18T09:00:00Z"),
    ...overrides,
  };
}

function makeEightFileFixture() {
  const files = {
    "lines/working.md":[
      "---",
      "id: PE-1",
      "status: working",
      "who: \"@claude\"",
      "created: 2026-12-18 09:00",
      "---",
      "",
      "# Working Task",
      "",
      "## Ask · 2026-12-18 09:00",
      "",
      "Build the report and check [guide](../docs/guide.md).",
      "",
      "## [x] Work 1 · @claude · 2 min",
      "",
      "Built [the output](../files/working/output.html).",
      "",
      "[Details](../works/working/work-1.md)",
      "",
    ].join("\n"),
    "files/working/output.html":"<!doctype html><html><body><h1>Output</h1></body></html>\n",
    "lines/finished.md":[
      "---",
      "id: PE-2",
      "status: done",
      "who: \"@claude\"",
      "created: 2026-12-17 09:00",
      "---",
      "",
      "# Finished Task",
      "",
      "## Ask · 2026-12-17 09:00",
      "",
      "Old ask.",
      "",
      "## [x] Work 1 · @claude · 1 min",
      "",
      "All done.",
      "",
    ].join("\n"),
    "works/working/work-1.md":"---\nstep: Work 1\n---\n\n## Result\n\nBuilt output.\n",
    "docs/guide.md":"# Guide\n\nProject documentation.\n",
    "MEMORY.md":"# Memory\n\n- Project rule.\n",
    "files/standalone/canvas.penecho.json":JSON.stringify({ version:2, bundleVersion:2, name:"Standalone", assets:[] }),
    "files/working/unrelated.html":"<!doctype html><html><body><h1>Unrelated</h1></body></html>\n",
  };
  const working = makeLine("working", {
    status:"working",
    stations:[{ id:"work-1", kind:"work", state:"done", reviewed:false, detail:"works/working/work-1.md", files:[{ name:"the output", path:"files/working/output.html", image:false }], pictures:[] }],
  });
  const finished = makeLine("finished", {
    status:"done",
    landed:true,
    stations:[{ id:"work-1", kind:"work", state:"done", reviewed:true, files:[], pictures:[] }],
  });
  const state = {
    format:2,
    rev:"rev-8",
    lines:[working, finished],
    backlog:[],
    landed:[],
    notes:[{ path:"docs/guide.md", title:"Guide" }],
    pictures:[{ source:"files/standalone/canvas.penecho.json", path:"files/standalone/canvas.png", canvas:true, loose:true }],
    files:Object.keys(files).map(p => ({ path:p, size:files[p].length, mtime:1000 })),
    artifacts:[],
    latestFiles:[],
    deleted:{ lines:[], nodes:[], canvases:[], files:[], days:7 },
  };
  return { files, names:Object.keys(files), state };
}

test("eight-file fixture: scopeOf and scopeOfAsync return only the working Task and its linked HTML output", async () => {
  const { files, names, state } = makeEightFileFixture();
  assert.equal(names.length, 8);
  const readCalls = [];
  const read = rel => {
    readCalls.push(rel);
    if (!Object.hasOwn(files, rel)) throw new Error(`ENOENT: ${rel}`);
    return files[rel];
  };
  const syncRes = [...scopeOf(state, names, read)].sort();
  const asyncRes = [...await scopeOfAsync(state, names, read)].sort();
  const expected = ["files/working/output.html", "lines/working.md"];
  assert.deepEqual(
    { sync:syncRes, async:asyncRes },
    { sync:expected, async:expected },
    `scopeOf returned ${syncRes.length} of ${names.length}, scopeOfAsync returned ${asyncRes.length} of ${names.length}: sync=${JSON.stringify(syncRes)} async=${JSON.stringify(asyncRes)}`,
  );
  assert.ok(!readCalls.includes("works/working/work-1.md"), "scopeOf/scopeOfAsync must not read Run files");
  assert.ok(!readCalls.includes("docs/guide.md"), "scopeOf/scopeOfAsync must not read Docs");
  assert.ok(!readCalls.includes("MEMORY.md"), "scopeOf/scopeOfAsync must not read MEMORY.md");
});

test("sidebar parity: shared railLineHidden and taskForSync agree across all Task states and exclude finished subtasks", () => {
  const { taskForSync, scopeTaskForSync } = loadProjection();
  assert.equal(typeof LINE_STATUS.railLineHidden, "function", "LINE_STATUS exports railLineHidden");
  assert.equal(taskForSync, scopeTaskForSync, "sync-scope re-exports the same taskForSync function");
  const pagesRailHidden = loadPagesRailHidden();
  const deletedIds = new Set(["del-by-id", "del-by-slug"]);

  const cases = [
    ["backlog", makeLine("backlog", { status:"not-started" }), true],
    ["review (done, unreviewed)", makeLine("rev-done", { status:"done", stations:[{ kind:"work", state:"done", reviewed:false }] }), true],
    ["review (ready, unreviewed)", makeLine("rev-ready", { status:"ready", stations:[{ kind:"work", state:"done", reviewed:false }] }), true],
    ["todo (done, reviewed, todo:true)", makeLine("todo", { status:"done", todo:true, stations:[{ kind:"work", state:"done", reviewed:true }] }), true],
    ["waiting (status)", makeLine("wait-s", { status:"waiting" }), true],
    ["waiting (asking)", makeLine("wait-a", { status:"done", asking:{ kind:"tool" }, stations:[{ kind:"work", state:"done", reviewed:true }] }), true],
    ["waiting (questions)", makeLine("wait-q", { status:"done", questions:[{ id:"q1", text:"Pick?", options:["A"] }], stations:[{ kind:"work", state:"done", reviewed:true }] }), true],
    ["waiting (numeric questions)", makeLine("wait-qn", { status:"done", questions:1, stations:[{ kind:"work", state:"done", reviewed:true }] }), true],
    ["active (working)", makeLine("active-w", { status:"working" }), true],
    ["active (running flag)", makeLine("active-r", { status:"done", running:true, stations:[{ kind:"work", state:"done", reviewed:true }] }), true],
    ["active (active station)", makeLine("active-st", { status:"done", stations:[{ kind:"work", state:"active", reviewed:false }] }), true],
    ["active (reviewing pending)", makeLine("active-rv", { status:"done", stations:[{ kind:"work", state:"done", reviewed:true, reviewing:true }] }), true],
    ["stopped", makeLine("stopped", { status:"stopped" }), true],
    ["paused (legacy)", makeLine("paused", { status:"paused" }), true],
    ["unsent (flag)", makeLine("unsent-f", { status:"done", unsent:true, stations:[{ kind:"work", state:"done", reviewed:true }] }), true],
    ["unsent (station)", makeLine("unsent-s", { status:"done", stations:[{ kind:"work", state:"done", reviewed:true }, { kind:"ask", unsent:true }] }), true],
    ["notes (status)", makeLine("notes", { status:"notes", stations:[{ kind:"note", state:"done" }] }), true],
    ["done with only note/canvas", makeLine("done-note", { status:"done", stations:[{ kind:"note", state:"done" }, { kind:"canvas", state:"done" }] }), true],
    ["done (reviewed)", makeLine("done-rev", { status:"done", landed:true, stations:[{ kind:"work", state:"done", reviewed:true }] }), false],
    ["ready (reviewed)", makeLine("ready-rev", { status:"ready", stations:[{ kind:"work", state:"done", reviewed:true }] }), false],
    ["landed (even unreviewed)", makeLine("landed", { status:"landed", landed:true, stations:[{ kind:"work", state:"done", reviewed:false }] }), false],
    ["done (no stations)", makeLine("done-empty", { status:"done", stations:[] }), false],
    ["done (only sent ask)", makeLine("done-ask", { status:"done", stations:[{ kind:"ask", state:"done" }] }), false],
    ["done (work missing reviewed bool)", makeLine("done-nobool", { status:"done", stations:[{ kind:"work", state:"done" }] }), false],
    ["deleted (flag)", makeLine("del-flag", { status:"working", deleted:true }), false],
    ["deleted (deletedAt)", makeLine("del-at", { status:"working", deletedAt:12345 }), false],
    ["deleted (deletedIds by id)", makeLine("other", { id:"del-by-id", slug:"other", status:"working" }), false],
    ["deleted (deletedIds by slug)", makeLine("del-by-slug", { id:"other-id", slug:"del-by-slug", status:"working" }), false],
    ["archived (flag)", makeLine("arch-f", { status:"working", archived:true }), false],
    ["closed (flag)", makeLine("closed-f", { status:"working", closed:true }), false],
    ["closed (status)", makeLine("closed-s", { status:"closed" }), false],
    ["nested active subtask (done parent)", makeLine("sub-active", { status:"working", orchestratedBy:"PE-done" }), true],
    ["nested waiting subtask (orchOwned)", makeLine("sub-orch-wait", { status:"waiting", orchestratedBy:"PE-parent", orchOwned:true }), true],
    ["nested review subtask (user-owned)", makeLine("sub-rev", { status:"done", orchestratedBy:"PE-parent", stations:[{ kind:"work", state:"done", reviewed:false }] }), true],
    ["nested stopped subtask", makeLine("sub-stop", { status:"stopped", orchestratedBy:"PE-parent" }), true],
    ["nested unsent subtask", makeLine("sub-unsent", { status:"done", orchestratedBy:"PE-parent", stations:[{ kind:"work", state:"done", reviewed:true }, { kind:"ask", unsent:true }] }), true],
    ["nested backlog subtask", makeLine("sub-backlog", { status:"not-started", orchestratedBy:"PE-parent" }), true],
    ["nested finished subtask (under working parent)", makeLine("sub-done", { status:"done", orchestratedBy:"PE-parent", stations:[{ kind:"work", state:"done", reviewed:true }] }), false],
    ["nested orchOwned unreviewed done subtask", makeLine("sub-orch-done", { status:"done", orchestratedBy:"PE-parent", orchOwned:true, stations:[{ kind:"work", state:"done", reviewed:false }] }), false],
    ["nested archived subtask", makeLine("sub-arch", { status:"working", archived:true, orchestratedBy:"PE-parent" }), false],
    ["nested deleted subtask", makeLine("sub-del", { status:"working", deleted:true, orchestratedBy:"PE-parent" }), false],
    ["null input", null, false],
  ];

  for (const [label, line, expected] of cases) {
    assert.equal(taskForSync(line, deletedIds), expected, `taskForSync(${label})`);
    if (line) {
      const shown = LINE_STATUS.shownState(line);
      assert.equal(pagesRailHidden(line, shown, deletedIds, false), !expected, `pages.js railLineHidden(${label})`);
      assert.equal(LINE_STATUS.railLineHidden(line, shown, deletedIds, false), !expected, `LINE_STATUS.railLineHidden(${label})`);
    }
  }
  // pages.js retains finished subtasks when finishedSub=true (PE-1894 local sidebar), while taskForSync excludes them.
  const finishedSub = makeLine("sub-done", { status:"done", orchestratedBy:"PE-parent", stations:[{ kind:"work", state:"done", reviewed:true }] });
  assert.equal(pagesRailHidden(finishedSub, LINE_STATUS.shownState(finishedSub), null, true), false, "local sidebar still keeps finishedSub when finishedSub=true");
  assert.equal(taskForSync(finishedSub, null), false, "taskForSync excludes finished subtasks");
});

test("scopeOf/scopeOfAsync: syncSince, deleted list, Run-only images, shared pictures, HTML assets, Canvas companions, Markdown outputs, traversal, and non-Task files", async () => {
  const tOld = Date.parse("2026-10-01T00:00:00Z");
  const tCut = Date.parse("2026-12-01T00:00:00Z");
  const tNew = Date.parse("2026-12-18T00:00:00Z");

  const files = {
    "lines/alpha.md":[
      "---",
      "id: PE-10",
      "status: working",
      "---",
      "# Alpha",
      "## Ask · 2026-12-18 09:00",
      "See ![shared](../files/shared/shared.png) and [page](../files/alpha/page.html) and [report](../files/alpha/report.md).",
      "Also ignore [doc](../docs/secret.md), [runbook](../runbooks/deploy.md), [mem](../MEMORY.md), [topic](../topics/arch.md), [note](../notes/n.md), [other](beta.md), [escape](../../outside.txt), [arch-pic](../archive/files/old/a.png), [enc](../files/alpha/%2e%2e/..%2fdocs/secret.md), [file](file:///etc/passwd), [incoming](../files/_incoming/stage.png), [folder](../files/alpha/).",
      "> On the Canvas [Board](../files/alpha/board.penecho.json)",
      "## [x] Work 1 · @claude",
      "Done.",
      "[Details](../works/alpha/work-1.md)",
      "",
    ].join("\n"),
    "lines/alpha.txt":"not markdown",
    "lines/beta.md":"---\nid: PE-11\nstatus: done\n---\n# Beta\n![shared](../files/shared/shared.png)\n",
    "lines/old-active.md":"---\nid: PE-12\nstatus: working\n---\n# Old Active\n",
    "lines/old-known.md":"---\nid: PE-13\nstatus: working\n---\n# Old Known\n",
    "lines/deleted-live.md":"---\nid: PE-14\nstatus: working\n---\n# Deleted Live\n",
    "lines/backlog-item.md":"---\nid: PE-15\nstatus: not-started\n---\n# Backlog\n",
    "works/alpha/work-1.md":"## Result\nDone. Saved [from output](../../files/alpha/from-output.pdf).\n## How it was done\n![run-only](../../files/alpha/run-only.png)\n",
    "works/alpha/work-1.tokens.json":"{}",
    "files/shared/shared.png":"SHARED",
    "files/alpha/run-only.png":"RUNONLY",
    "files/alpha/page.html":[
      "<!doctype html><html><head>",
      "<link rel='stylesheet' href='assets/app.css?v=1'>",
      "<link rel='canonical' href='https://example.com/page'>",
      "<script src='./assets/app.js'></script>",
      "</head><body>",
      "<!-- <img src='commented-out.png'> -->",
      "<img src='hero.png#top' srcset='thumb-1x.png 1x, thumb-2x.png 2x'>",
      "<video poster='poster.jpg'></video>",
      "<iframe src='sub/frame.html'></iframe>",
      "<a href='unrelated-link.html'>ignore</a>",
      "<img src='data:image/png;base64,AAAA'>",
      "<img src='https://cdn.example.com/x.png'>",
      "<img src='/abs/path.png'>",
      "<img src='../beta/leak.png'>",
      "<img src='../../docs/secret.png'>",
      "<img src='../../../etc/passwd'>",
      "<style>.x{background:url(inline-bg.png)}</style>",
      "<div style=\"background-image:url('attr-bg.png')\"></div>",
      "</body></html>",
    ].join("\n"),
    "files/alpha/assets/app.css":"/* url(ignored.png) */ @import 'theme.css'; body{background:url(../css-bg.png?x=1)} .bad{background:url(../../beta/leak2.png)}",
    "files/alpha/assets/theme.css":".t{color:red}",
    "files/alpha/assets/app.js":"console.log(1);",
    "files/alpha/hero.png":"H",
    "files/alpha/thumb-1x.png":"T1",
    "files/alpha/thumb-2x.png":"T2",
    "files/alpha/poster.jpg":"P",
    "files/alpha/sub/frame.html":"<html><body><img src='inner.png'><img src='../../beta/leak3.png'></body></html>",
    "files/alpha/sub/inner.png":"I",
    "files/alpha/inline-bg.png":"IB",
    "files/alpha/attr-bg.png":"AB",
    "files/alpha/css-bg.png":"CB",
    "files/alpha/commented-out.png":"NO",
    "files/alpha/ignored.png":"NO",
    "files/alpha/unrelated-link.html":"NO",
    "files/alpha/unrelated-sibling.html":"NO",
    "files/alpha/runs/scratch-1.json":"{}",
    "files/alpha/report.md":"# Report\n![fig](figure.png)\n[doc](../../docs/secret.md)\n[leak](../beta/leak.png)\n",
    "files/alpha/figure.png":"FIG",
    "files/alpha/board.penecho.json":"{}",
    "files/alpha/board.png":"BP",
    "files/alpha/board.webp":"BW",
    "files/alpha/board.diagram.json":"{}",
    "files/alpha/board.explorer.html":"<html><link rel='stylesheet' href='widget.css'></html>",
    "files/alpha/widget.css":".w{}",
    "files/alpha/board.note.json":"{}",
    "files/alpha/board.slide-01.html":"<html></html>",
    "files/alpha/board.slide-01.png":"SP",
    "files/alpha/board+extra.diagram.json":"{}",
    "files/alpha/board.scratch.log":"NO",
    "files/alpha/from-output.pdf":"PDF",
    "files/alpha/from-result.csv":"CSV",
    "files/beta/leak.png":"NO",
    "files/beta/leak2.png":"NO",
    "files/beta/leak3.png":"NO",
    "files/standalone/canvas.penecho.json":"{}",
    "files/standalone/canvas.png":"NO",
    "files/_incoming/stage.png":"NO",
    "docs/secret.md":"# Secret",
    "docs/secret.png":"NO",
    "runbooks/deploy.md":"# Deploy",
    "MEMORY.md":"# Mem",
    "README.md":"# Readme",
    "understanding.md":"# U",
    "topics/arch.md":"# Topic",
    "notes/n.md":"# Note",
    "archive/files/old/a.png":"NO",
    ".penecho/code-map/index.json":"{}",
    "../outside.txt":"NO",
    "files/alpha/../beta/leak.png":"NO",
    "files/alpha/\0bad.png":"NO",
    "files\\alpha\\win.png":"NO",
  };
  const alpha = makeLine("alpha", {
    status:"working",
    lastActivityAt:tNew, updatedAt:tNew,
    stations:[{
      id:"work-1", kind:"work", state:"done", reviewed:false, detail:"works/alpha/work-1.md",
      files:[], pictures:[],
      canvas:{ path:"files/alpha/board.penecho.json" },
      outputs:[
        { kind:"document", path:"files/alpha/from-output.pdf" },
        { kind:"page", path:"/Users/alice/code/proto.html", code:true },
        { kind:"line", path:"lines/beta.md", line:"beta" },
        { kind:"document", path:"docs/secret.md" },
      ],
    }],
    result:{ text:"Saved [csv](../../files/alpha/from-result.csv) and [doc](../../docs/secret.md).", files:[] },
  });
  const beta = makeLine("beta", { status:"done", landed:true, lastActivityAt:tNew, stations:[{ kind:"work", state:"done", reviewed:true }] });
  const oldActive = makeLine("old-active", { status:"working", lastActivityAt:tOld, updatedAt:tOld, createdAt:tOld });
  const oldKnown = makeLine("old-known", { status:"working", lastActivityAt:tOld, updatedAt:tOld, createdAt:tOld });
  const deletedLive = makeLine("deleted-live", { status:"working", lastActivityAt:tNew });
  const backlogItem = makeLine("backlog-item", { status:"not-started", queued:true, lastActivityAt:tNew });

  const state = {
    format:2, rev:"r1",
    lines:[alpha, beta, oldActive, oldKnown, deletedLive],
    backlog:[backlogItem],
    landed:[makeLine("archived-x", { status:"closed", archived:true, closed:true, lastActivityAt:tNew })],
    notes:[{ path:"docs/secret.md" }, { path:"notes/n.md" }],
    pictures:[{ source:"files/standalone/canvas.penecho.json", path:"files/standalone/canvas.png", canvas:true }],
    files:[], artifacts:[], latestFiles:[],
    deleted:{ lines:[{ id:"deleted-live", slug:"deleted-live" }], nodes:[], canvases:[], files:[], days:7 },
  };
  const read = rel => {
    if (!Object.hasOwn(files, rel)) throw new Error(`ENOENT ${rel}`);
    return files[rel];
  };
  const opts = { syncSince:tCut, syncStartedAt:tCut, knownRemote:new Set(["lines/old-known.md", "lines/beta.md"]) };
  const gotSync = [...scopeOf(state, Object.keys(files), read, () => {}, opts)].sort();
  const gotAsync = [...await scopeOfAsync(state, Object.keys(files), read, () => {}, opts)].sort();
  assert.deepEqual(gotSync, gotAsync, "scopeOf and scopeOfAsync match");

  const expected = [
    "files/alpha/assets/app.css",
    "files/alpha/assets/app.js",
    "files/alpha/assets/theme.css",
    "files/alpha/attr-bg.png",
    "files/alpha/board+extra.diagram.json",
    "files/alpha/board.diagram.json",
    "files/alpha/board.explorer.html",
    "files/alpha/board.note.json",
    "files/alpha/board.penecho.json",
    "files/alpha/board.png",
    "files/alpha/board.slide-01.html",
    "files/alpha/board.slide-01.png",
    "files/alpha/css-bg.png",
    "files/alpha/figure.png",
    "files/alpha/from-output.pdf",
    "files/alpha/from-result.csv",
    "files/alpha/hero.png",
    "files/alpha/inline-bg.png",
    "files/alpha/page.html",
    "files/alpha/poster.jpg",
    "files/alpha/report.md",
    "files/alpha/thumb-1x.png",
    "files/alpha/thumb-2x.png",
    "files/alpha/widget.css",
    "files/shared/shared.png",
    "lines/alpha.md",
    "lines/backlog-item.md",
    "lines/old-known.md",
  ].sort();
  assert.deepEqual(gotSync, expected);

  // Once alpha finishes too, the shared picture leaves scope.
  const alphaDone = makeLine("alpha", { status:"done", landed:true, lastActivityAt:tNew, stations:[{ kind:"work", state:"done", reviewed:true }] });
  const afterDone = scopeOf({ ...state, lines:[alphaDone, beta], backlog:[] }, Object.keys(files), read);
  assert.equal(afterDone.has("files/shared/shared.png"), false, "shared picture drops once no eligible Task references it");
  assert.equal(afterDone.size, 0);

  // Unreadable eligible Task or HTML triggers onUnreadable callback.
  const unread = [];
  scopeOf({ ...state, lines:[alpha], backlog:[] }, Object.keys(files), rel => {
    if (rel === "files/alpha/page.html") throw new Error("EACCES");
    return read(rel);
  }, rel => unread.push(rel));
  assert.deepEqual(unread, ["files/alpha/page.html"]);
});

test("symlinks are rejected by scopeOf, scopeOfAsync, syncScope, and syncScopeAsync; metadata is preserved", async () => {
  const { root, docsPath, service, project, write } = makeProject("Symlinks");
  const outsideFile = path.join(root, "outside-secret.png");
  fs.writeFileSync(outsideFile, "OUTSIDE");
  write("files/source/real.png", "REAL");
  write("files/a/ok.png", "OK");
  write("files/a/page.html", "<html><img src='ok.png'><img src='link-in.png'><img src='link-out.png'><img src='linkdir/x.png'></html>");
  fs.symlinkSync(path.join(docsPath, "files/source/real.png"), path.join(docsPath, "files/a/link-in.png"));
  fs.symlinkSync(outsideFile, path.join(docsPath, "files/a/link-out.png"));
  fs.symlinkSync(path.join(root, "does-not-exist.png"), path.join(docsPath, "files/a/broken.png"));
  fs.symlinkSync(path.join(docsPath, "files/source"), path.join(docsPath, "files/a/linkdir"));
  write("lines/a.md", [
    "---", "id: PE-20", "status: working", "---", "# A",
    "## Ask · 2026-12-18 09:00",
    "![ok](../files/a/ok.png) ![in](../files/a/link-in.png) ![out](../files/a/link-out.png) ![broken](../files/a/broken.png) ![dir](../files/a/linkdir/real.png) [p](../files/a/page.html)",
    "## [ ] Work 1 · @claude", "",
  ].join("\n"));

  const explicitFiles = [
    "lines/a.md",
    "files/a/ok.png",
    "files/a/page.html",
    "files/a/link-in.png",
    "files/a/link-out.png",
    "files/a/broken.png",
    "files/a/linkdir/real.png",
    "files/source/real.png",
  ].map(p => ({ path:p, size:10, mtime:1000 }));

  const keepSync = syncScope(service, project, { files:explicitFiles });
  const keepAsync = await syncScopeAsync(service, project, { files:explicitFiles });
  assert.deepEqual([...keepSync].sort(), ["files/a/ok.png", "files/a/page.html", "lines/a.md"]);
  assert.deepEqual([...keepAsync].sort(), ["files/a/ok.png", "files/a/page.html", "lines/a.md"]);
  for (const k of [keepSync, keepAsync]) {
    assert.ok(k.state && typeof k.state === "object", "state metadata preserved");
    assert.ok("baseRev" in k, "baseRev metadata preserved");
    assert.equal(k.incomplete, false, "incomplete metadata preserved");
    assert.ok("stateVersion" in k, "stateVersion metadata preserved");
    assert.ok("snapshotVersion" in k, "snapshotVersion metadata preserved");
  }

  // scopeOf with { root } also rejects symlinks.
  const direct = scopeOf(keepSync.state, explicitFiles.map(f => f.path), rel => fs.readFileSync(path.join(docsPath, rel), "utf8"), () => {}, { root:docsPath });
  assert.deepEqual([...direct].sort(), ["files/a/ok.png", "files/a/page.html", "lines/a.md"]);

  // scopeOf with custom isSymlink rejects flagged paths.
  const directFn = await scopeOfAsync(keepSync.state, ["lines/a.md", "files/a/ok.png"], rel => fs.readFileSync(path.join(docsPath, rel), "utf8"), () => {}, { isSymlink:rel => rel === "files/a/ok.png" });
  assert.deepEqual([...directFn].sort(), ["lines/a.md"]);
});

test("projectTaskBytes retains user-visible Task content & pending controls, drops forbidden content, is deterministic and parseable", () => {
  const { projectTaskBytes } = loadProjection();

  // Non-Task files pass through unchanged.
  const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
  assert.equal(projectTaskBytes("files/a/pic.png", bin, new Set(["files/a/pic.png"])).equals(bin), true);
  const html = Buffer.from("<html><body>/Users/alice/keep-in-html</body></html>");
  assert.equal(projectTaskBytes("files/a/out.html", html, new Set()).equals(html), true);

  const raw = [
    "---",
    "id: PE-42",
    "status: waiting",
    "who: \"@claude\"",
    "why: \"Waiting for your computer\"",
    "created: 2026-12-18 10:00",
    "title by: you",
    "last work: 3",
    "area: Core",
    "labels: Sync, Fast",
    "priority: 1",
    "code: /Users/alice/workspace/SENTINEL_PATH_FRONT",
    "branch: feat/SENTINEL_BRANCH",
    "base: main",
    "git: yes",
    "code map version: v_SENTINEL_CODEMAP",
    "code map targets: mod_SENTINEL_CODEMAP_TARGET",
    "codex thread: thr_SENTINEL_SESSION",
    "import session: sess_SENTINEL_SESSION_2",
    "docs read: docs/SENTINEL_DOC_FRONT.md",
    "memory used: \"[{\\\"text\\\":\\\"SENTINEL_MEMORY_FRONT\\\"}]\"",
    "context sent: 99999",
    "saved agent: claude-SENTINEL_AGENT",
    "orchestrated by: PE-999",
    "orchestrated by slug: SENTINEL_EXCLUDED_PARENT",
    "orchestrator work: work-9",
    "---",
    "",
    "# Keep This Title",
    "",
    "<!-- status: PenEcho keeps this current -->",
    "> [!status] Waiting on Work 1 · @claude",
    "<!-- /status -->",
    "",
    "## Brief",
    "",
    "Internal brief SENTINEL_BRIEF.",
    "",
    "## Questions for you",
    "",
    "Tick one here, in any Markdown editor, or in PenEcho.",
    "",
    "**Ship option A or B?** (@claude)",
    "<!-- question-id: 0123456789abcdef -->",
    "<!-- work: work-1 -->",
    "",
    "- [ ] Option A",
    "- [x] Option B",
    "",
    "## Handoffs between agents",
    "",
    "> @claude to @codex: SENTINEL_HANDOFF",
    "",
    "## Ask · 2026-12-18 10:00",
    "",
    "Please render the chart and check [external](https://example.com/spec).",
    "",
    "<penecho-context>",
    "Read /Users/alice/SENTINEL_PATH_CTX",
    "</penecho-context>",
    "<system-reminder>SENTINEL_SYSTEM_REMINDER</system-reminder>",
    "[Attached: /Users/alice/SENTINEL_PATH_ATTACHED]",
    "",
    "![kept](../files/a/kept.png)",
    "![dropped](../files/a/not-kept.png)",
    "[doc](../docs/SENTINEL_DOC_LINK.md)",
    "[mem](../MEMORY.md)",
    "> On the Canvas [Kept Board](../files/a/board.penecho.json)",
    "> On the Canvas [Drop Board](../files/a/drop-board.penecho.json)",
    "> Refers to [Work 0](../works/a/work-0.md): SENTINEL_REFER",
    "<!-- penecho-import: " + "a".repeat(64) + " -->",
    "",
    "## [x] Work 1 · @claude · 3 min",
    "",
    "Here is the visible answer with [output](../files/a/out.html) and path /Users/alice/SENTINEL_PATH_BODY and C:\\Users\\alice\\SENTINEL_WIN_PATH and ~/SENTINEL_HOME_PATH and file:///Users/alice/SENTINEL_FILE_URL.",
    "",
    "```bash",
    "echo SENTINEL_COMMAND_FENCE",
    "```",
    "",
    "```log",
    "[ERROR] SENTINEL_LOG_FENCE",
    "```",
    "",
    "```jsonl",
    "{\"type\":\"assistant\",\"session_id\":\"SENTINEL_SESSION_JSONL\"}",
    "```",
    "",
    "- Ran `npm test SENTINEL_COMMAND_ROW`",
    "- Read `src/SENTINEL_PATH_ROW.js`",
    "$ curl https://internal SENTINEL_COMMAND_PROMPT",
    "Command: node SENTINEL_COMMAND_LINE",
    "Token evidence: works/a/work-1.tokens.json SENTINEL_TOKEN_LINE",
    "Session transcript: SENTINEL_SESSION_LINE",
    "{\"type\":\"system\",\"session_id\":\"SENTINEL_SESSION_INLINE\"}",
    "",
    "<details><summary>Logs and commands</summary>SENTINEL_DETAILS_LOG</details>",
    "<details><summary>Full solution</summary>Keep study solution.</details>",
    "",
    "### Tasks for you",
    "",
    "- [ ] Review the chart",
    "",
    "### How it was done",
    "",
    "- Edited `SENTINEL_HOW`",
    "",
    "### Token evidence",
    "",
    "inputTokens: 12345 SENTINEL_TOKEN_SEC",
    "",
    "### Logs",
    "",
    "SENTINEL_LOG_SEC",
    "",
    "[Details](../works/a/work-1.md)",
    "[Details](a/work-1.md)",
    "",
    "## Logs",
    "",
    "SENTINEL_TOP_LOG",
    "",
    "## [x] Orchestrator review · @codex · 1 min",
    "",
    "SENTINEL_ORCH_REVIEW",
    "<!-- penecho-review-of: work-1 -->",
    "",
    "## Ask · 2026-12-18 10:15 · Not sent",
    "",
    "Follow up question.",
    "",
    "> Held · computer · agent claude · computer comp_12345678",
    "",
  ].join("\n");

  const keep = new Set(["lines/a.md", "files/a/kept.png", "files/a/out.html", "files/a/board.penecho.json"]);
  const projectedBuf = projectTaskBytes("lines/a.md", Buffer.from(raw, "utf8"), keep);
  assert.ok(Buffer.isBuffer(projectedBuf));
  const projected = projectedBuf.toString("utf8");

  // Determinism across repeated calls, reversed Set order, CRLF, and edits to dropped content.
  const keepRev = new Set([...keep].reverse());
  assert.equal(projectTaskBytes("lines/a.md", raw.replace(/\n/g, "\r\n"), keepRev).equals(projectedBuf), true, "deterministic across CRLF and Set order");
  const tweaked = raw
    .replace("SENTINEL_CODEMAP", "SENTINEL_CODEMAP_CHANGED")
    .replace("SENTINEL_LOG_SEC", "SENTINEL_LOG_SEC_CHANGED\nextra line");
  assert.equal(projectTaskBytes("lines/a.md", tweaked, keep).equals(projectedBuf), true, "byte-identical when only dropped local content changes");
  assert.equal(projectTaskBytes("lines/a.md", projectedBuf, keep).equals(projectedBuf), true, "idempotent");

  // No SENTINEL string may survive anywhere in projected Task bytes.
  assert.doesNotMatch(projected, /SENTINEL_[A-Z0-9_]+/, `leaked sentinel in:\n${projected}`);
  assert.doesNotMatch(projected, /\.\.\/works\//, "no ../works/ detail link");
  assert.doesNotMatch(projected, /not-kept\.png/, "no disallowed attachment");
  assert.doesNotMatch(projected, /drop-board\.penecho\.json/, "no disallowed canvas");
  assert.doesNotMatch(projected, /MEMORY\.md/, "no MEMORY.md link");
  assert.doesNotMatch(projected, /code map/i, "no code map metadata");
  assert.doesNotMatch(projected, /\.tokens\.json/, "no token evidence file");
  assert.doesNotMatch(projected, /penecho-import/, "no session import marker");

  // Required visible content and pending controls remain parseable.
  const parsed = F.parseLine(projected);
  assert.equal(parsed.front.id, "PE-42");
  assert.equal(parsed.front.status, "waiting");
  assert.equal(parsed.front.why, "Waiting for your computer");
  assert.equal(parsed.front["last work"], "3");
  assert.equal(parsed.title, "Keep This Title");
  assert.equal(parsed.questions.length, 1);
  assert.equal(parsed.questions[0].text, "Ship option A or B?");
  assert.equal(parsed.questions[0].id, "0123456789abcdef");
  assert.deepEqual(parsed.questions[0].options, ["Option A", "Option B"]);
  assert.equal(parsed.questions[0].ticked, "Option B");
  assert.match(projected, /Please render the chart/);
  assert.match(projected, /https:\/\/example\.com\/spec/);
  assert.match(projected, /!\[kept\]\(\.\.\/files\/a\/kept\.png\)/);
  assert.match(projected, /\[output\]\(\.\.\/files\/a\/out\.html\)/);
  assert.match(projected, /> On the Canvas \[Kept Board\]\(\.\.\/files\/a\/board\.penecho\.json\)/);
  assert.match(projected, /Here is the visible answer/);
  assert.match(projected, /Keep study solution\./);
  assert.match(projected, /- \[ \] Review the chart/);
  const held = CA.heldAsks(parsed);
  assert.equal(held.length, 1);
  assert.deepEqual(held[0], { step:"ask-2", agent:"claude", computer:"comp_12345678", preset:"" });
  assert.ok(parsed.steps.some(s => F.isUnsent(s) && /Follow up question\./.test(s.text)));
});

test("cloudView, cloudViewAsync, viewFor deltas, and summaryOf block all excluded data and sentinels while preserving empty arrays and takenSlugHashes", async () => {
  const { docsPath, codePath, service, project, write, read } = makeProject("Sentinels");
  const slugHash = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

  const taskMd = [
    "---",
    "id: PE-100",
    "status: working",
    "who: \"@claude\"",
    `code: ${codePath}`,
    "code map version: v_SENTINEL_CODEMAP",
    "code map targets: mod_SENTINEL_CODEMAP",
    "created: 2026-12-18 11:00",
    "---",
    "",
    "# Active Task",
    "",
    "## Ask · 2026-12-18 11:00",
    "",
    "Show the diagram ![kept](../files/active/kept.png).",
    "",
    "## [x] Work 1 · @claude · 1 min",
    "",
    "Visible summary text.",
    "",
    "[Details](../works/active/work-1.md)",
    "",
  ].join("\n");
  const runMd = [
    "---",
    "line: ../../lines/active.md",
    "step: Work 1",
    "who: \"@claude\"",
    "docs read: docs/guide.md",
    "docs in prompt: docs/guide.md",
    "memory used: \"[{\\\"text\\\":\\\"SENTINEL_MEMORY_USED\\\"}]\"",
    "autopilot why: SENTINEL_RUN_WHY",
    "orch note: SENTINEL_RUN_ORCH_NOTE",
    "---",
    "",
    "## Result",
    "",
    "Visible summary text.",
    "",
    "## How it was done",
    "",
    "- Ran `echo SENTINEL_RUN_CMD`",
    `- Read \`${codePath}/SENTINEL_RUN_PATH.js\``,
    "- Viewed `files/active/run-only.png`",
    "",
  ].join("\n");
  const docMd = "# SENTINEL_DOC_TITLE\n\nSENTINEL_DOC_BODY\n";
  const memMd = "# Memory\n\n- SENTINEL_MEMORY_BODY (PE-1, 2026-12-18)\n";

  write("lines/active.md", taskMd);
  write("works/active/work-1.md", runMd);
  write("works/active/work-1.tokens.json", JSON.stringify({ version:1, workId:"active:work-1", agent:"claude", sentinel:"SENTINEL_TOKEN_FILE", events:[] }));
  write("files/active/kept.png", "KEPT");
  write("files/active/run-only.png", "RUNONLY");
  write("files/active/unrelated.html", "<html>SENTINEL_SIBLING</html>");
  write("files/standalone/canvas.penecho.json", JSON.stringify({ version:2, bundleVersion:2, name:"SENTINEL_STANDALONE", assets:[] }));
  write("docs/guide.md", docMd);
  write("MEMORY.md", memMd);
  write("topics/secret-topic.md", "---\nrecord_type: topic\ntitle: SENTINEL_TOPIC\n---\n\nSENTINEL_TOPIC_BODY\n");
  write("lines/finished-slug.md", "---\nid: PE-101\nstatus: done\n---\n# SENTINEL_FINISHED_TITLE\n## Ask · 2026-12-18 08:00\nSENTINEL_FINISHED_ASK\n");
  write("lines/archived-slug.md", "---\nid: PE-102\nstatus: closed\n---\n# SENTINEL_ARCHIVED_TITLE\n## Ask · 2026-12-18 07:00\nSENTINEL_ARCHIVED_ASK\n");
  service.store.placeLine(project, "archived-slug", true);

  const diskBefore = {
    task:read("lines/active.md"),
    run:read("works/active/work-1.md"),
    doc:read("docs/guide.md"),
    mem:read("MEMORY.md"),
  };

  const keep = await syncScopeAsync(service, project);
  assert.deepEqual([...keep].sort(), ["files/active/kept.png", "lines/active.md"]);

  // Augment state with extra local-only fields that could leak if spread without allowlist.
  const baseState = keep.state;
  const noisyState = {
    ...baseState,
    knowledge:[{ path:"topics/secret-topic.md", title:"SENTINEL_TOPIC", goal:"SENTINEL_TOPIC_GOAL" }],
    areas:["SENTINEL_AREA"],
    areaDetails:{ a:"SENTINEL_AREA_DETAIL" },
    understanding:true,
    extraLeakedField:"SENTINEL_EXTRA_TOP",
    project:{
      ...baseState.project,
      prompt:"SENTINEL_PROJECT_PROMPT",
      memoryCommand:`sh '${docsPath}/.penecho/memory' SENTINEL_MEM_CMD`,
      favoriteFiles:["files/active/kept.png", "docs/guide.md", "files/active/SENTINEL_FAV.png"],
      lineOrder:["active", "finished-slug", "SENTINEL_ORDER"],
      folders:[{ path:`${codePath}/SENTINEL_FOLDER`, name:"SENTINEL_FOLDER", branches:{ main:"SENTINEL_BRANCH" } }],
    },
    tokens:{
      records:[{ workId:"w1", lineId:"finished-slug", evidencePath:"works/finished-slug/work-1.tokens.json", manifest:"SENTINEL_TOKEN_MANIFEST" }],
      starts:[{ workId:"w1", status:"compared", note:"SENTINEL_TOKEN_START" }],
      daily:[],
    },
    lines:baseState.lines.map(l => l.slug === "active" ? {
      ...l,
      mapVersionId:"v_SENTINEL_CODEMAP",
      mapTargets:["SENTINEL_CODEMAP_TARGET"],
      currentMapVersionId:"v_SENTINEL_CODEMAP_CUR",
      codeFolder:"SENTINEL_CODE_FOLDER",
      touchedFolders:["SENTINEL_TOUCHED_FOLDER"],
      routeWhy:"SENTINEL_ROUTE_WHY",
      extraLineSecret:"SENTINEL_EXTRA_LINE",
      stations:l.stations.map(s => ({
        ...s,
        state:s.kind === "work" ? "active" : s.state,
        now:"npm test --grep SENTINEL_NOW_CMD",
        docsRead:["docs/guide.md"],
        docReads:[{ path:"docs/guide.md", title:"SENTINEL_DOC_READ_TITLE" }],
        promptDocs:["docs/guide.md"],
        memoryUsed:[{ text:"SENTINEL_MEM_USED" }],
        memorySaved:[{ text:"SENTINEL_MEM_SAVED" }],
        agentAutoWhy:"SENTINEL_AUTO_WHY",
        orchNote:"SENTINEL_ORCH_NOTE",
        extraStationSecret:"SENTINEL_EXTRA_STATION",
      })),
    } : l),
    files:[
      ...baseState.files,
      { path:"files/active/kept.png", size:4, mtime:1, kind:"picture", line:"finished-slug", step:"work-1", deletion:{ folder:"", files:["files/active/kept.png", "files/active/SENTINEL_DEL.webp"] } },
    ],
    artifacts:[
      { id:"a1", line:"active", path:"https://claude.ai/artifact/abcdef12", title:"Keep" },
      { id:"a2", line:"finished-slug", path:"https://claude.ai/artifact/zzzzzz99", title:"SENTINEL_ARTIFACT" },
      { id:"a3", line:"", path:"https://claude.ai/artifact/yyyyyy88", title:"SENTINEL_UNOWNED_ARTIFACT" },
    ],
    deleted:{ lines:[{ id:"del-1", slug:"SENTINEL_DELETED_SLUG", title:"SENTINEL_DELETED_TITLE" }], nodes:[], canvases:[], files:[], days:7 },
  };

  const view1 = cloudView(noisyState, keep, { project });
  const view2 = await cloudViewAsync(noisyState, keep, { project });
  const view1Again = cloudView(noisyState, keep, { project });
  assert.equal(JSON.stringify(view1), JSON.stringify(view2), "cloudView and cloudViewAsync are identical");
  assert.equal(view1.lines[0], view1Again.lines[0], "unchanged line keeps object identity across cloudView calls");
  assert.equal(view1.tokens, view1Again.tokens, "empty tokens keeps object identity across cloudView calls");

  // Format-2 contract and required empty arrays.
  assert.equal(view1.format, 2);
  assert.deepEqual(view1.lines.map(l => l.slug), ["active"]);
  assert.deepEqual(view1.landed, []);
  assert.deepEqual(view1.backlog, []);
  assert.deepEqual(view1.notes, []);
  assert.deepEqual(view1.knowledge, []);
  assert.deepEqual(view1.areas, []);
  assert.deepEqual(view1.areaDetails, {});
  assert.equal(view1.understanding, false);
  assert.deepEqual(view1.deleted, { lines:[], nodes:[], canvases:[], files:[], days:7 });
  assert.deepEqual(view1.deletionWarnings, []);
  assert.deepEqual(view1.conflicts, []);
  assert.deepEqual(view1.branches, {});
  assert.deepEqual(view1.tokens.records, []);
  assert.deepEqual(view1.tokens.starts, []);
  assert.deepEqual(view1.tokens.daily, []);
  assert.deepEqual(view1.artifacts.map(a => a.id), ["a1"]);
  assert.deepEqual(view1.project.lineOrder, ["active"]);
  assert.deepEqual(view1.project.favoriteFiles, ["files/active/kept.png"]);
  assert.equal(view1.lines[0].stations.find(s => s.kind === "work").now, "Working");
  assert.equal(view1.lines[0].stations.find(s => s.kind === "work").detail, "");
  assert.equal(view1.lines[0].stations.find(s => s.kind === "work").tokenEvidencePath, null);
  assert.equal(view1.lines[0].stations.find(s => s.kind === "work").docsRead, undefined);

  // Opaque collision protection covers active, finished, archived, and deleted slugs without revealing raw names.
  for (const s of ["active", "finished-slug", "archived-slug", "SENTINEL_DELETED_SLUG"]) {
    assert.ok(view1.takenSlugHashes.includes(slugHash(s)), `takenSlugHashes contains hash for ${s}`);
  }

  const viewJson = JSON.stringify(view1);
  assert.doesNotMatch(viewJson, /SENTINEL_/, `sentinel leaked into cloudView: ${viewJson.match(/.{0,40}SENTINEL_[A-Z0-9_]*.{0,40}/)?.[0]}`);
  assert.doesNotMatch(viewJson, /finished-slug|archived-slug/, "excluded slugs not in cloudView");
  assert.doesNotMatch(viewJson, /works\/active\/work-1/, "no Run path in cloudView");
  assert.doesNotMatch(viewJson, /docs\/guide\.md/, "no Doc path in cloudView");
  assert.ok(!viewJson.includes(docsPath) && !viewJson.includes(codePath), "no local project root paths in cloudView");

  // Summaries (both with keep and without keep).
  const sumWithKeep = summaryOf(service, project, { state:noisyState, keep });
  const sumNoKeep = summaryOf(service, project, { state:noisyState });
  assert.deepEqual(sumWithKeep.lines.map(l => l.path), ["lines/active.md"]);
  assert.equal(sumWithKeep.notes, 0);
  assert.deepEqual(sumNoKeep.lines.map(l => l.path), ["lines/active.md"]);
  assert.equal(sumNoKeep.notes, 0);
  assert.doesNotMatch(JSON.stringify(sumWithKeep), /SENTINEL_|finished-slug|archived-slug|docs\/guide|works\//);
  assert.doesNotMatch(JSON.stringify(sumNoKeep), /SENTINEL_|finished-slug|archived-slug|docs\/guide|works\//);

  // lineSummary / lastWorkOf filter disallowed files when keep is passed.
  const ls = lineSummary(makeLine("a", {
    title:"Task /Users/alice/SENTINEL_TITLE_PATH",
    stations:[
      { kind:"work", state:"done", reviewed:false, agent:"claude", files:[{ path:"files/a/kept.png", image:true }, { path:"files/a/unkept.png", image:true }, { path:"docs/secret.md", image:false }], pictures:[{ path:"files/a/unkept.png" }, { path:"files/a/kept.png" }] },
      { kind:"orch-review", state:"done", label:"SENTINEL_ORCH_STEP" },
    ],
  }), new Set(["lines/a.md", "files/a/kept.png"]));
  assert.equal(ls.lastWork.picture, "files/a/kept.png");
  assert.equal(ls.lastWork.files, 0);
  assert.equal(ls.steps.some(s => s.kind === "orch-review"), false);
  assert.doesNotMatch(JSON.stringify(ls), /SENTINEL_|unkept\.png|docs\/secret/);
  assert.equal(lastWorkOf(makeLine("a", { stations:[] })), null);

  // Full view + delta via viewFor: excluded edits do not leak, and changes to eligible Task emit clean delta.
  const holders = new Map();
  const full = await viewFor(service, project, holders, "", 1, (p, o) => syncScopeAsync(service, p, o));
  assert.ok(full.body.state);
  assert.doesNotMatch(JSON.stringify(full.body), /SENTINEL_|finished-slug|archived-slug|works\/active\/work-1|docs\/guide/);

  // Modify excluded Run, Doc, and finished Task -> viewFor emits same (or zero sentinel in delta).
  write("works/active/work-1.md", runMd.replace("SENTINEL_RUN_CMD", "SENTINEL_RUN_CMD_V2"));
  write("docs/guide.md", "# SENTINEL_DOC_V2\n");
  write("lines/finished-slug.md", "---\nid: PE-101\nstatus: done\n---\n# SENTINEL_FINISHED_V2\n");
  service.changedState();
  const deltaExcluded = await viewFor(service, project, holders, full.tag, 2, (p, o) => syncScopeAsync(service, p, o));
  assert.doesNotMatch(JSON.stringify(deltaExcluded.body), /SENTINEL_|finished-slug|archived-slug|works\/active\/work-1|docs\/guide/);
  assert.equal(deltaExcluded.same, true, "editing only excluded files produces same:true");

  // Modify eligible Task's visible Ask + add a forbidden path -> delta has new visible text and zero sentinels.
  write("lines/active.md", `${taskMd}\n## Ask · 2026-12-18 11:30 · Not sent\n\nNew visible follow-up near /Users/alice/SENTINEL_DELTA_PATH.\n`);
  service.changedState();
  const deltaVisible = await viewFor(service, project, holders, full.tag, 3, (p, o) => syncScopeAsync(service, p, o));
  const deltaJson = JSON.stringify(deltaVisible.body);
  assert.ok(deltaVisible.body.delta, "expected delta payload");
  assert.match(deltaJson, /New visible follow-up/);
  assert.doesNotMatch(deltaJson, /SENTINEL_|works\/active\/work-1|docs\/guide/);

  // Projection never modifies local files on disk (restore taskMd comparison against before-edit files).
  const { projectTaskBytes } = loadProjection();
  const beforeProj = read("lines/active.md");
  projectTaskBytes("lines/active.md", beforeProj, keep);
  assert.equal(read("lines/active.md").equals(beforeProj), true, "projectTaskBytes never rewrites local Task file");
  assert.equal(read("MEMORY.md").equals(diskBefore.mem), true, "MEMORY.md untouched on disk");
  // Local state still sees the full unprojected Task, Run detail, and Doc.
  const localState = service.stateOf(project);
  const localActive = localState.lines.find(l => l.slug === "active");
  assert.equal(localActive.stations.find(s => s.kind === "work").detail, "works/active/work-1.md");
  assert.ok(localState.landed.some(l => l.slug === "archived-slug"));
  assert.ok(F.parseLine(read("lines/active.md").toString("utf8")).front["code map version"] === "v_SENTINEL_CODEMAP");

  // Local editing continues to work on the full original file without losing local-only metadata or Run links.
  const edited = F.insertAsk(read("lines/active.md").toString("utf8"), F.askStep({ words:"Local edit after projection.", when:"2026-12-18 11:45" }));
  service.writeDoc(project, "active", edited);
  const afterEdit = service.readDoc(project, "active");
  assert.match(afterEdit, /Local edit after projection\./);
  assert.match(afterEdit, /code map version: v_SENTINEL_CODEMAP/);
  assert.match(afterEdit, /\[Details\]\(\.\.\/works\/active\/work-1\.md\)/);

  // Finishing and reviewing active removes it from the next delta with no sentinel content leaked.
  await service.act(project, "active", "review-all", {});
  const doneText = F.setFront(F.updateSteps(service.readDoc(project, "active"), steps => {
    for (let i = steps.length - 1; i >= 0; i--) if (F.isUnsent(steps[i])) steps.splice(i, 1);
  }), { status:"done" });
  service.writeDoc(project, "active", doneText);
  service.changedState();
  const deltaDone = await viewFor(service, project, holders, deltaVisible.tag, 4, (p, o) => syncScopeAsync(service, p, o));
  assert.doesNotMatch(JSON.stringify(deltaDone.body), /SENTINEL_|works\/active\/work-1|docs\/guide/);
  assert.deepEqual(deltaDone.body.delta?.lists?.lines, { keys:[], put:[] }, "finished reviewed Task leaves view delta");
  assert.deepEqual(deltaDone.body.delta?.lists?.files, { keys:[], put:[] }, "finished Task files leave view delta");
});

test("nested Tasks in scopeOf/scopeOfAsync and parent front matter retention in projectTaskBytes", async () => {
  const { projectTaskBytes } = loadProjection();
  const files = {
    "lines/parent-working.md":"---\nid: PE-P1\nstatus: working\norchestrator: yes\n---\n# Parent Working\n",
    "lines/sub-finished.md":"---\nid: PE-S1\nstatus: done\norchestrated by: PE-P1\norchestrated by slug: parent-working\n---\n# Sub Finished\n",
    "lines/sub-working.md":"---\nid: PE-S2\nstatus: working\norchestrated by: PE-P1\norchestrated by slug: parent-working\nparent: parent-working\n---\n# Sub Working\n\n## Ask · 2026-12-18 09:00\n\n![/Users/alice/SENTINEL_LBL/shot.png](../files/sub-working/shot.png)\n",
    "lines/parent-done.md":"---\nid: PE-P2\nstatus: done\norchestrator: yes\n---\n# Parent Done\n",
    "lines/sub-of-done.md":"---\nid: PE-S3\nstatus: working\norchestrated by: PE-P2\norchestrated by slug: parent-done\n---\n# Sub Of Done\n## Ask · 2026-12-18 09:00\nCheck /custom-secret-root/sub/SENTINEL_DEEP.\n",
    "files/sub-working/shot.png":"PNG",
  };
  const state = {
    format:2, rev:"rn",
    lines:[
      makeLine("parent-working", { status:"working", orchestrator:true, orchestratorRef:"PE-P1" }),
      makeLine("sub-finished", { status:"done", landed:true, orchestratedBy:"PE-P1", orchestratedBySlug:"parent-working", stations:[{ kind:"work", state:"done", reviewed:true }] }),
      makeLine("sub-working", { status:"working", orchestratedBy:"PE-P1", orchestratedBySlug:"parent-working" }),
      makeLine("parent-done", { status:"done", landed:true, orchestrator:true, orchestratorRef:"PE-P2", stations:[{ kind:"work", state:"done", reviewed:true }] }),
      makeLine("sub-of-done", { status:"working", orchestratedBy:"PE-P2", orchestratedBySlug:"parent-done" }),
    ],
    backlog:[], landed:[], notes:[], pictures:[], files:[], artifacts:[], latestFiles:[],
    deleted:{ lines:[], nodes:[], canvases:[], files:[], days:7 },
  };
  const read = rel => files[rel];
  const keepSync = scopeOf(state, Object.keys(files), read);
  const keepAsync = await scopeOfAsync(state, Object.keys(files), read);
  const expected = ["files/sub-working/shot.png", "lines/parent-working.md", "lines/sub-of-done.md", "lines/sub-working.md"];
  assert.deepEqual([...keepSync].sort(), expected);
  assert.deepEqual([...keepAsync].sort(), expected);

  // Kept parent metadata survives; excluded parent metadata and deep absolute paths drop; kept link label is scrubbed while preserving href.
  const subKeep = projectTaskBytes("lines/sub-working.md", files["lines/sub-working.md"], keepSync).toString("utf8");
  assert.match(subKeep, /orchestrated by: PE-P1/);
  assert.match(subKeep, /orchestrated by slug: parent-working/);
  assert.match(subKeep, /parent: parent-working/);
  assert.match(subKeep, /!\[shot\.png\]\(\.\.\/files\/sub-working\/shot\.png\)/);
  assert.doesNotMatch(subKeep, /SENTINEL_LBL/);

  const subDrop = projectTaskBytes("lines/sub-of-done.md", files["lines/sub-of-done.md"], keepSync).toString("utf8");
  assert.doesNotMatch(subDrop, /parent-done|PE-P2|SENTINEL_DEEP/);
});

test("large HTML (> 4 MiB MAX_TEXT) parses external deps without marking scope incomplete or caching raw bytes (PE-2608)", async () => {
  const { rawHtmlRefs, rawCssRefs } = loadProjection();
  const { service, project, write } = makeProject("LargeHtml");
  const bigData = "A".repeat(4_500_000);
  const html = `<!doctype html><link rel="stylesheet" href="./asset.css"><img src="data:image/png;base64,${bigData}">`;
  const css = `body { background: url("data:image/svg+xml;base64,PHN2Zz4="); } .logo { background: url("./logo.png"); }`;
  write("lines/big.md", "---\nid: PE-BIG\nstatus: working\n---\n# Big\n\n## Ask · 2026-12-18 10:00\n\nSee [page](../files/big/page.html).\n");
  const htmlFile = write("files/big/page.html", html);
  write("files/big/asset.css", css);
  write("files/big/logo.png", "PNG");

  assert.deepEqual([...rawHtmlRefs(html)], ["./asset.css"], "rawHtmlRefs skips data: URIs");
  assert.deepEqual([...rawCssRefs(css)], ["./logo.png"], "rawCssRefs skips data: URIs");

  const origReadFileSync = fs.readFileSync;
  let bigReads = 0;
  fs.readFileSync = function (file, ...rest) {
    if (file === htmlFile) bigReads++;
    return origReadFileSync.call(this, file, ...rest);
  };
  try {
    const keep1 = await syncScopeAsync(service, project);
    assert.equal(keep1.incomplete, false, "TOO_LARGE HTML does not mark scope incomplete");
    assert.deepEqual([...keep1].sort(), ["files/big/asset.css", "files/big/logo.png", "files/big/page.html", "lines/big.md"]);
    assert.equal(bigReads, 1, "large HTML read once on cache miss");
    const cachedKeys = [...(service.store.cache?.keys?.() || [])];
    assert.equal(cachedKeys.some(k => String(k).includes("files/big/page.html")), false, "raw large HTML bytes are not kept in store.cache");

    const keep2 = await syncScopeAsync(service, project);
    assert.equal(keep2.incomplete, false);
    assert.equal(bigReads, 1, "second syncScopeAsync reuses largeRefCache without re-reading HTML");
  } finally {
    fs.readFileSync = origReadFileSync;
  }

  // Genuine I/O/permission errors still mark scope incomplete.
  const origReadText = service.store.readText.bind(service.store);
  service.store.readText = (proj, rel, opts) => {
    if (rel === "files/big/asset.css") throw Object.assign(new Error("denied"), { code:"EACCES" });
    return origReadText(proj, rel, opts);
  };
  try {
    const keepErr = await syncScopeAsync(service, project);
    assert.equal(keepErr.incomplete, true, "EACCES still marks scope incomplete");
  } finally {
    service.store.readText = origReadText;
  }
});

test("syncScopeAsync waits for inflightStartup and shares cachedStateAsync when cold (PE-2608)", async () => {
  const { service, project, write } = makeProject("ShareState");
  write("lines/active.md", "---\nid: PE-SH\nstatus: working\n---\n# Active\n");
  let releaseStartup, startupDone = false;
  service.inflightStartup.set(project.id, new Promise(resolve => { releaseStartup = () => { startupDone = true; resolve(null); }; }));

  const origMake = Service.prototype.makeStateAsync;
  let makeCalls = 0, makeDuringStartup = 0;
  Service.prototype.makeStateAsync = async function (proj, ...rest) {
    if (this === service && proj.id === project.id) {
      makeCalls++;
      if (!startupDone) makeDuringStartup++;
    }
    return origMake.call(this, proj, ...rest);
  };
  try {
    const p1 = syncScopeAsync(service, project);
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(makeDuringStartup, 0, "does not start full makeStateAsync while inflightStartup is active");
    releaseStartup();
    service.inflightStartup.delete(project.id);
    const p2 = service.cachedStateAsync(project);
    const [keep] = await Promise.all([p1, p2]);
    assert.equal(makeCalls, 1, "shares single-flight cachedStateAsync instead of running duplicate makeStateAsync");
    assert.ok(keep.has("lines/active.md"));
  } finally {
    Service.prototype.makeStateAsync = origMake;
  }
});

test("P0 regression: scopeOf/scopeOfAsync/syncScope/syncScopeAsync/cloudView/summaryOf exclude files linked only in stripped Task sections while keeping shown content", async () => {
  const { projectTaskBytes } = loadProjection();
  const { service, project, write } = makeProject("P0StrippedLinks");

  const taskMd = [
    "---",
    "id: PE-P0",
    "status: working",
    "who: \"@claude\"",
    "why: \"See [front-secret](../files/t/front-secret.png)\"",
    "created: 2026-12-18 12:00",
    "---",
    "",
    "# Projected Links Only",
    "",
    "Preamble stray [preamble-secret](../files/t/preamble-secret.pdf).",
    "",
    "## Brief",
    "",
    "Internal brief [brief-secret](../files/t/brief-secret.pdf) and ![brief-img](../files/t/brief-secret.png).",
    "",
    "## Handoffs between agents",
    "",
    "> @claude to @codex: inspect [handoff-secret](../files/t/handoff-secret.pdf) and ![handoff-img](../files/t/handoff-secret.png) and ![also-shown](../files/t/both-shown-and-handoff.png)",
    "",
    "## Questions for you",
    "",
    "**Keep [q-shown](../files/t/q-shown.png)?** (@claude)",
    "<!--",
    "[q-comment-secret](../files/t/q-comment-secret.pdf)",
    "-->",
    "- [ ] Yes",
    "",
    "## Ask · 2026-12-18 12:00",
    "",
    "Please review ![ask-shown](../files/t/ask-shown.png) and ![both](../files/t/both-shown-and-handoff.png).",
    "",
    "<penecho-context>",
    "Context ![ctx-secret](../files/t/ctx-secret.png) and [ctx-doc](../files/t/ctx-secret.pdf)",
    "> On the Canvas [Ctx Board](../files/t/ctx-board.penecho.json)",
    "</penecho-context>",
    "",
    "> Refers to [Ask 0](../files/t/refer-secret.pdf)",
    "> On the Canvas [Shown Board](../files/t/shown-board.penecho.json)",
    "",
    "## [x] Work 1 · @claude · 2 min",
    "",
    "<details><summary>Logs</summary>Early ![early-log-secret](../files/t/early-log-secret.png).</details>",
    "",
    "Visible answer with [work-shown](../files/t/work-shown.pdf) and ![study-pic](../files/t/work-shown.png).",
    "",
    "<details><summary>Full solution</summary>See ![solution-shown](../files/t/solution-shown.png).</details>",
    "<details><summary>Run details</summary>Private ![details-secret](../files/t/details-secret.png) and [details-doc](../files/t/details-secret.pdf).</details>",
    "",
    "Hello <!-- multi-line comment",
    "![comment-secret](../files/t/comment-secret.png)",
    "--> done.",
    "",
    "```bash",
    "echo \"[bash-secret](../files/t/bash-secret.pdf)\"",
    "```",
    "",
    "```markdown",
    "![fence-secret](../files/t/fence-secret.png)",
    "```",
    "",
    "### How it was done",
    "",
    "![how-secret-only](../files/t/how-secret.png)",
    "",
    "![how-canvas](../files/t/how-board.png)",
    "",
    "![shared-from-other](../files/shared/used-by-other.png)",
    "",
    "- Read [how-doc](../files/t/how-secret.pdf)",
    "",
    "### Run details",
    "",
    "See [run-detail-secret](../files/t/run-detail-secret.pdf).",
    "",
    "### Logs",
    "",
    "See [log-secret](../files/t/log-secret.pdf).",
    "",
    "[Details](../files/t/details-label-secret.md)",
    "",
    "[Details](../works/t/work-1.md)",
    "",
    "## [x] Orchestrator review · @codex · 1 min",
    "",
    "![orch-secret](../files/t/orch-secret.png)",
    "[orch-doc](../files/t/orch-secret.pdf)",
    "",
    "## Logs",
    "",
    "![top-log-secret](../files/t/top-log-secret.png)",
    "",
  ].join("\n");

  const runMd = [
    "---",
    "line: ../../lines/t.md",
    "step: Work 1",
    "who: \"@claude\"",
    "---",
    "",
    "## Result",
    "",
    "Visible result with [res-shown](../../files/t/res-shown.csv).",
    "",
    "### Run details",
    "",
    "Hidden result detail [res-secret](../../files/t/res-secret.pdf) and plain files/t/plain-res-secret.pdf.",
    "",
    "## How it was done",
    "",
    "- Read ![work-how-secret](../../files/t/work-how-secret.png)",
    "",
  ].join("\n");

  const otherMd = [
    "---",
    "id: PE-P0B",
    "status: working",
    "created: 2026-12-18 12:01",
    "---",
    "",
    "# Other Task",
    "",
    "## Ask · 2026-12-18 12:01",
    "",
    "Actually uses ![shared](../files/shared/used-by-other.png).",
    "",
  ].join("\n");

  const shownFiles = [
    "files/t/ask-shown.png",
    "files/t/both-shown-and-handoff.png",
    "files/t/q-shown.png",
    "files/t/shown-board.penecho.json",
    "files/t/shown-board.png",
    "files/t/work-shown.pdf",
    "files/t/work-shown.png",
    "files/t/solution-shown.png",
    "files/t/res-shown.csv",
    "files/shared/used-by-other.png",
  ];
  const secretFiles = [
    "files/t/front-secret.png",
    "files/t/preamble-secret.pdf",
    "files/t/brief-secret.pdf",
    "files/t/brief-secret.png",
    "files/t/handoff-secret.pdf",
    "files/t/handoff-secret.png",
    "files/t/q-comment-secret.pdf",
    "files/t/ctx-secret.png",
    "files/t/ctx-secret.pdf",
    "files/t/ctx-board.penecho.json",
    "files/t/ctx-board.png",
    "files/t/refer-secret.pdf",
    "files/t/early-log-secret.png",
    "files/t/details-secret.png",
    "files/t/details-secret.pdf",
    "files/t/comment-secret.png",
    "files/t/bash-secret.pdf",
    "files/t/fence-secret.png",
    "files/t/how-secret.png",
    "files/t/how-secret.pdf",
    "files/t/how-board.penecho.json",
    "files/t/how-board.png",
    "files/t/run-detail-secret.pdf",
    "files/t/log-secret.pdf",
    "files/t/details-label-secret.md",
    "files/t/orch-secret.png",
    "files/t/orch-secret.pdf",
    "files/t/top-log-secret.png",
    "files/t/res-secret.pdf",
    "files/t/plain-res-secret.pdf",
    "files/t/work-how-secret.png",
  ];

  write("lines/t.md", taskMd);
  write("works/t/work-1.md", runMd);
  write("lines/other.md", otherMd);
  for (const rel of [...shownFiles, ...secretFiles]) {
    write(rel, rel.endsWith(".json") ? JSON.stringify({ version:2, bundleVersion:2, name:"B", assets:[] }) : `DATA:${rel}`);
  }

  const state = service.stateOf(project);
  const names = ["lines/t.md", "lines/other.md", "works/t/work-1.md", ...shownFiles, ...secretFiles];
  const read = rel => fs.readFileSync(path.join(project.docsPath, rel), "utf8");
  const expected = ["lines/other.md", "lines/t.md", ...shownFiles].sort();

  const kSync = scopeOf(state, names, read);
  const kAsync = await scopeOfAsync(state, names, read);
  const kSvcSync = syncScope(service, project);
  const kSvcAsync = await syncScopeAsync(service, project);

  assert.deepEqual([...kSync].sort(), expected, "scopeOf matches exact projected asset set");
  assert.deepEqual([...kAsync].sort(), expected, "scopeOfAsync matches exact projected asset set");
  assert.deepEqual([...kSvcSync].sort(), expected, "syncScope matches exact projected asset set");
  assert.deepEqual([...kSvcAsync].sort(), expected, "syncScopeAsync matches exact projected asset set");

  // Projected Task bytes also contain zero secret file references from stripped sections while retaining shown ones.
  // front-secret.png (YAML `why` scalar) and fence-secret.png (inside a non-dropped ```markdown fence) stay as literal
  // text only and are still excluded from scope and attachment lists above/below.
  const literalOnlySecrets = new Set(["files/t/front-secret.png", "files/t/fence-secret.png"]);
  const proj = projectTaskBytes("lines/t.md", taskMd, kSvcSync).toString("utf8");
  for (const rel of secretFiles) {
    if (literalOnlySecrets.has(rel)) continue;
    assert.equal(proj.includes(path.posix.basename(rel)), false, `projected bytes omit ${rel}`);
  }

  // cloudView and cloudViewAsync never attach a stripped-only file (even one kept by another eligible Task) to Task t.
  const cv = cloudView(state, kSvcSync, { project });
  const cvAsync = await cloudViewAsync(state, kSvcAsync, { project });
  assert.equal(JSON.stringify(cv), JSON.stringify(cvAsync));
  const lineT = cv.lines.find(l => l.slug === "t");
  const lineTJson = JSON.stringify(lineT);
  const lineTAttachmentJson = JSON.stringify({
    pictures:lineT.pictures,
    askFiles:lineT.ask.files,
    resultFiles:lineT.result.files,
    stations:lineT.stations.map(s => ({ files:s.files, pictures:s.pictures, outputs:s.outputs, canvas:s.canvas })),
  });
  assert.equal(lineTJson.includes("used-by-other.png"), false, "cloudView omits stripped-only ref on Task t even when kept for Task other");
  for (const rel of secretFiles) {
    assert.equal(lineTAttachmentJson.includes(path.posix.basename(rel)), false, `cloudView Task t attachments omit ${rel}`);
    if (rel !== "files/t/fence-secret.png") {
      assert.equal(lineTJson.includes(path.posix.basename(rel)), false, `cloudView Task t omits ${rel}`);
    }
  }
  const sharedFileEntry = cv.files.find(f => f.path === "files/shared/used-by-other.png");
  assert.ok(sharedFileEntry && sharedFileEntry.line !== "t", "cloudView files list does not attribute shared file to stripped Task t");
  const lineOther = cv.lines.find(l => l.slug === "other");
  assert.equal(JSON.stringify(lineOther).includes("used-by-other.png"), true, "cloudView keeps shared file on Task other");

  // cloudView called with a plain Set (no scopeGuards) still omits attachments from stripped sections in station text.
  const syntheticLine = makeLine("syn", {
    pictures:[{ path:"files/syn/hidden.png" }, { path:"files/syn/shown.png" }],
    stations:[{
      id:"work-1", kind:"work", state:"done", reviewed:false,
      text:"Visible ![shown](../files/syn/shown.png).\n\n### Run details\n\nHidden ![hidden](../files/syn/hidden.png).",
      pictures:[{ path:"files/syn/hidden.png" }, { path:"files/syn/shown.png" }],
      files:[{ path:"files/syn/hidden.png", image:true }, { path:"files/syn/shown.png", image:true }],
    }],
  });
  const synView = cloudView(
    { format:2, rev:"rs", lines:[syntheticLine], backlog:[], landed:[], files:[], notes:[], pictures:[], artifacts:[], latestFiles:[] },
    new Set(["lines/syn.md", "files/syn/hidden.png", "files/syn/shown.png"]),
  );
  assert.deepEqual(synView.lines[0].pictures.map(p => p.path), ["files/syn/shown.png"]);
  assert.deepEqual(synView.lines[0].stations[0].files.map(f => f.path), ["files/syn/shown.png"]);

  // Unreadable Task file triggers onUnreadable and does not pull in unverified state attachments.
  const unread = [];
  const kUnread = scopeOf(state, names, rel => {
    if (rel === "lines/t.md") throw Object.assign(new Error("EACCES"), { code:"EACCES" });
    return read(rel);
  }, rel => unread.push(rel));
  assert.deepEqual(unread, ["lines/t.md"]);
  assert.equal(kUnread.has("files/t/how-secret.png"), false);
  assert.equal(kUnread.has("files/t/handoff-secret.pdf"), false);

  // summaryOf and lastWorkOf never count or pick stripped-only attachments (even without keep).
  const sumWithKeep = summaryOf(service, project, { state, keep:kSvcSync });
  const sumNoKeep = summaryOf(service, project, { state });
  const tWithKeep = sumWithKeep.lines.find(l => l.path === "lines/t.md");
  const tNoKeep = sumNoKeep.lines.find(l => l.path === "lines/t.md");
  assert.equal(tWithKeep.lastWork.picture, "files/t/work-shown.png");
  assert.equal(tWithKeep.lastWork.files, 1);
  assert.equal(tNoKeep.lastWork.picture, "files/t/work-shown.png");
  assert.equal(tNoKeep.lastWork.files, 1);
  const strippedOnlyWork = makeLine("sw", {
    stations:[{
      id:"work-1", kind:"work", state:"done", reviewed:false,
      text:"Done.\n\n### How it was done\n\nSee ![hidden](../files/sw/hidden.png) and [doc](../files/sw/hidden.pdf).",
      pictures:[{ path:"files/sw/hidden.png" }],
      files:[{ path:"files/sw/hidden.png", image:true }, { path:"files/sw/hidden.pdf", image:false }],
    }],
  });
  const lw = lastWorkOf(strippedOnlyWork, null);
  assert.equal(lw.picture, null, "lastWorkOf ignores stripped-only picture");
  assert.equal(lw.files, 0, "lastWorkOf ignores stripped-only file");
});

test("P0 regression: rawHtmlRefs and HTML scope follow only genuine subresources (never <a href>, arbitrary src, or non-stylesheet/icon <link>)", async () => {
  const { rawHtmlRefs } = loadProjection();
  const html = [
    "<!doctype html><html><head>",
    "<title><img src='title-secret.png'></title>",
    "<link rel='stylesheet' href='styles/main.css'>",
    "<link rel='icon' href='favicon.ico'>",
    "<link rel='shortcut icon' href='shortcut.png'>",
    "<link rel='apple-touch-icon' href='apple.png'>",
    "<link rel='alternate stylesheet' href='alt.css'>",
    "<link href='no-rel.pdf'>",
    "<link rel='prefetch' href='prefetch.pdf'>",
    "<link rel='preload' href='preload.pdf'>",
    "<link rel='manifest' href='app.webmanifest'>",
    "<link rel='alternate' href='feed.xml'>",
    "<link rel='canonical' rel='stylesheet' href='dup-rel.css'>",
    "<link rel='stylesheet' href='other-from-link-xlink.css' xlink:href='xlink-on-link.pdf'>",
    "<script src='app.js'></script>",
    "<script type='module' src='mod.mjs'></script>",
    "<script type='application/json' src='data.json'>{\"x\":\"<img src='script-body.png'>\"}</script>",
    "<style>.a{background:url('inline.png')} @import 'imported.css';</style>",
    "</head><body>",
    "<a href='other.pdf'>Download PDF</a>",
    "<a href='other.html'>Navigate</a>",
    "<a title=\"<img src='attr-injected.png'>\" href='still-ignored.pdf'>Link</a>",
    "<area href='area.pdf'>",
    "<form action='form.pdf'><button formaction='btn.pdf'>Go</button></form>",
    "<img src='hero.png' srcset='hero-2x.png 2x' data-src='lazy-secret.png' href='img-href.pdf' longdesc='long.html'>",
    "<img src='disguised.html'>",
    "<picture><source srcset='pic.webp 1x, pic-2x.webp 2x' src='pic-src.png'></picture>",
    "<video src='clip.mp4' poster='poster.jpg'><source src='clip.webm'></video>",
    "<audio src='sound.mp3'><source src='sound.ogg'></audio>",
    "<div style='background-image:url(div-bg.png)' src='div-src.png' poster='div-poster.jpg' srcset='div-set.png 1x'></div>",
    "<iframe src='sub/frame.html'></iframe>",
    "<iframe src='frame.pdf'></iframe>",
    "<object data='obj.pdf'></object>",
    "<embed src='emb.pdf'>",
    "<input type='image' src='input.png'>",
    "<svg><image href='svg-img.png'/><use href='sprite.svg#x'/></svg>",
    "<textarea><img src='textarea-secret.png'></textarea>",
    "</body></html>",
  ].join("\n");

  const refs = [...rawHtmlRefs(html)].sort();
  assert.deepEqual(refs, [
    "alt.css",
    "app.js",
    "apple.png",
    "clip.mp4",
    "clip.webm",
    "div-bg.png",
    "disguised.html",
    "favicon.ico",
    "hero-2x.png",
    "hero.png",
    "imported.css",
    "inline.png",
    "mod.mjs",
    "other-from-link-xlink.css",
    "pic-2x.webp",
    "pic-src.png",
    "pic.webp",
    "poster.jpg",
    "shortcut.png",
    "sound.mp3",
    "sound.ogg",
    "styles/main.css",
  ].sort());

  // End-to-end scopeOf/scopeOfAsync bounded to the HTML document's folder; <a href="other.pdf"> and non-subresources are excluded,
  // while <img src> and CSS deps are included; <img src="disguised.html"> is not crawled as an HTML page.
  const files = {
    "lines/h.md":"---\nid: PE-H\nstatus: working\n---\n# H\n## Ask · 2026-12-18 12:00\nSee [out](../files/h/page.html).\n",
    "files/h/page.html":html,
    "files/h/hero.png":"H",
    "files/h/hero-2x.png":"H2",
    "files/h/styles/main.css":"body{background:url(bg.png)} .esc{background:url(../../outside/no.png)}",
    "files/h/styles/bg.png":"BG",
    "files/h/imported.css":".i{}",
    "files/h/favicon.ico":"ICO",
    "files/h/app.js":"1",
    "files/h/sound.mp3":"M",
    "files/h/clip.mp4":"V",
    "files/h/poster.jpg":"P",
    "files/h/disguised.html":"<html><img src='never-crawl.png'></html>",
    "files/h/never-crawl.png":"NO",
    "files/h/other.pdf":"NO",
    "files/h/other.html":"NO",
    "files/h/no-rel.pdf":"NO",
    "files/h/prefetch.pdf":"NO",
    "files/h/preload.pdf":"NO",
    "files/h/app.webmanifest":"NO",
    "files/h/dup-rel.css":"NO",
    "files/h/data.json":"NO",
    "files/h/attr-injected.png":"NO",
    "files/h/textarea-secret.png":"NO",
    "files/h/title-secret.png":"NO",
    "files/h/sub/frame.html":"<html><img src='inner.png'></html>",
    "files/h/sub/inner.png":"NO",
    "files/h/obj.pdf":"NO",
    "files/h/emb.pdf":"NO",
    "files/h/div-src.png":"NO",
    "files/h/svg-img.png":"NO",
    "files/h/sprite.svg":"NO",
    "files/outside/no.png":"NO",
  };
  const state = {
    format:2, rev:"rh",
    lines:[makeLine("h", { status:"working" })],
    backlog:[], landed:[], notes:[], pictures:[], files:[], artifacts:[], latestFiles:[],
    deleted:{ lines:[], nodes:[], canvases:[], files:[], days:7 },
  };
  const read = rel => files[rel];
  const expected = [
    "files/h/app.js",
    "files/h/clip.mp4",
    "files/h/disguised.html",
    "files/h/favicon.ico",
    "files/h/hero-2x.png",
    "files/h/hero.png",
    "files/h/imported.css",
    "files/h/page.html",
    "files/h/poster.jpg",
    "files/h/sound.mp3",
    "files/h/styles/bg.png",
    "files/h/styles/main.css",
    "lines/h.md",
  ].sort();
  assert.deepEqual([...scopeOf(state, Object.keys(files), read)].sort(), expected, "scopeOf HTML deps match strict subresources");
  assert.deepEqual([...await scopeOfAsync(state, Object.keys(files), read)].sort(), expected, "scopeOfAsync HTML deps match strict subresources");
});

test("P0 follow-up (1): earlier Run hidden result links cannot bypass guard while earlier Run visible outputs still sync", async () => {
  const { projectTaskBytes } = loadProjection();
  const { service, project, write } = makeProject("Followup1EarlierRun");

  const taskMd = [
    "---",
    "id: PE-F1",
    "status: working",
    "who: \"@claude\"",
    "created: 2026-12-18 12:00",
    "---",
    "",
    "# Earlier Run Guard",
    "",
    "## Ask · 2026-12-18 12:00",
    "",
    "Run two passes.",
    "",
    "## [x] Work 1 · @claude · 1 min",
    "",
    "First pass done.",
    "",
    "[Details](../works/t/work-1.md)",
    "",
    "## [x] Work 2 · @claude · 1 min",
    "",
    "Plain answer.",
    "",
    "[Details](../works/t/work-2.md)",
    "",
  ].join("\n");

  const work1Md = [
    "---",
    "line: ../../lines/t.md",
    "step: Work 1",
    "who: \"@claude\"",
    "---",
    "",
    "## Result",
    "",
    "<!-- result: the agent's last message -->",
    "First pass produced [earlier-ok](../../files/t/earlier-ok.pdf).",
    "",
    "### Run details",
    "",
    "Inspect [private](../../files/t/private.pdf), [shared](../../files/shared/earlier-shared.pdf), and plain files/t/plain-earlier-secret.pdf.",
    "<!-- /result -->",
    "",
    "## How it was done",
    "",
    "- Wrote `files/t/how-earlier-secret.pdf`",
    "",
  ].join("\n");

  const work2Md = [
    "---",
    "line: ../../lines/t.md",
    "step: Work 2",
    "who: \"@claude\"",
    "---",
    "",
    "## Result",
    "",
    "<!-- result: the agent's last message -->",
    "Plain answer.",
    "<!-- /result -->",
    "",
  ].join("\n");

  const otherMd = [
    "---",
    "id: PE-F1B",
    "status: working",
    "created: 2026-12-18 12:05",
    "---",
    "",
    "# Other Task",
    "",
    "## Ask · 2026-12-18 12:05",
    "",
    "Uses [shared](../files/shared/earlier-shared.pdf).",
    "",
  ].join("\n");

  const allAssets = [
    "files/t/earlier-ok.pdf",
    "files/t/private.pdf",
    "files/t/plain-earlier-secret.pdf",
    "files/t/how-earlier-secret.pdf",
    "files/t/ghost.pdf",
    "files/shared/earlier-shared.pdf",
  ];
  write("lines/t.md", taskMd);
  write("works/t/work-1.md", work1Md);
  write("works/t/work-2.md", work2Md);
  write("lines/other.md", otherMd);
  for (const rel of allAssets) write(rel, `DATA:${rel}`);

  const baseState = service.stateOf(project);
  // Also inject a stale/derived state.files entry attributed to a non-existent step.
  const state = {
    ...baseState,
    files: [
      ...baseState.files,
      { path: "files/t/ghost.pdf", size: 10, mtime: 1000, kind: "document", line: "t", step: "work-99" },
    ],
  };
  const names = ["lines/t.md", "lines/other.md", "works/t/work-1.md", "works/t/work-2.md", ...allAssets];
  const read = rel => fs.readFileSync(path.join(project.docsPath, rel), "utf8");
  const expected = ["files/shared/earlier-shared.pdf", "files/t/earlier-ok.pdf", "lines/other.md", "lines/t.md"];

  const kSync = scopeOf(state, names, read);
  const kAsync = await scopeOfAsync(state, names, read);
  const kSvcSync = syncScope(service, project, { state });
  const kSvcAsync = await syncScopeAsync(service, project, { state });

  assert.deepEqual([...kSync].sort(), expected, "scopeOf excludes earlier-Run stripped/unverified files");
  assert.deepEqual([...kAsync].sort(), expected, "scopeOfAsync excludes earlier-Run stripped/unverified files");
  assert.deepEqual([...kSvcSync].sort(), expected, "syncScope excludes earlier-Run stripped/unverified files");
  assert.deepEqual([...kSvcAsync].sort(), expected, "syncScopeAsync excludes earlier-Run stripped/unverified files");

  const proj = projectTaskBytes("lines/t.md", taskMd, kSync).toString("utf8");
  assert.equal(proj.includes("private.pdf"), false);

  const cv = cloudView(state, kSync, { project });
  const cvAsync = await cloudViewAsync(state, kAsync, { project });
  assert.equal(JSON.stringify(cv), JSON.stringify(cvAsync));
  assert.equal(cv.files.some(f => f.path === "files/t/private.pdf"), false, "cloudView omits private.pdf");
  const sharedEntry = cv.files.find(f => f.path === "files/shared/earlier-shared.pdf");
  assert.ok(sharedEntry && sharedEntry.line !== "t", "cloudView does not associate earlier-Run stripped shared file with Task t");
  const lineT = cv.lines.find(l => l.slug === "t");
  assert.equal(JSON.stringify(lineT).includes("private.pdf"), false, "cloudView Task t omits private.pdf");
  assert.equal(JSON.stringify(lineT).includes("earlier-shared.pdf"), false, "cloudView Task t omits earlier-shared.pdf");
  assert.equal(JSON.stringify(lineT).includes("earlier-ok.pdf"), true, "cloudView Task t keeps earlier-ok.pdf");

  // Unreadable earlier Run fails closed and invokes onUnreadable.
  const unread = [];
  const kUnread = scopeOf(state, names, rel => {
    if (rel === "works/t/work-1.md") throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return read(rel);
  }, rel => unread.push(rel));
  const unreadAsync = [];
  const kUnreadAsync = await scopeOfAsync(state, names, rel => {
    if (rel === "works/t/work-1.md") throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return read(rel);
  }, rel => unreadAsync.push(rel));
  assert.deepEqual(unread, ["works/t/work-1.md"]);
  assert.deepEqual(unreadAsync, ["works/t/work-1.md"]);
  assert.equal(kUnread.has("files/t/private.pdf"), false);
  assert.equal(kUnread.has("files/t/earlier-ok.pdf"), false);
  assert.equal(kUnreadAsync.has("files/t/private.pdf"), false);
  assert.equal(kUnreadAsync.has("files/t/earlier-ok.pdf"), false);

  // Stopped Work whose `## How it was done` wrote a file (not in `## Result`) must not enter scope, cloudView, or summaryOf.
  const stoppedMd = [
    "---", "id: PE-F1S", "status: stopped", "created: 2026-12-18 12:10", "---",
    "# Stopped",
    "## Ask · 2026-12-18 12:10", "Try it.",
    "## [ ] Work 1 · @claude · Stopped", "Stopped early.", "[Details](../works/st/work-1.md)",
  ].join("\n");
  const stoppedWorkMd = "---\nline: ../../lines/st.md\nstep: Work 1\nstop why: cancelled\n---\n\n## Result\n\n## How it was done\n\n- Wrote `files/st/stopped-how-secret.pdf`\n";
  write("lines/st.md", stoppedMd);
  write("works/st/work-1.md", stoppedWorkMd);
  write("files/st/stopped-how-secret.pdf", "SECRET");
  const stState = service.stateOf(project);
  const stNames = [...names, "lines/st.md", "works/st/work-1.md", "files/st/stopped-how-secret.pdf"];
  assert.equal(scopeOf(stState, stNames, read).has("files/st/stopped-how-secret.pdf"), false);
  assert.equal((await scopeOfAsync(stState, stNames, read)).has("files/st/stopped-how-secret.pdf"), false);
  const sumNoKeep = summaryOf(service, project, { state:stState });
  assert.equal(JSON.stringify(sumNoKeep).includes("private.pdf"), false);
  assert.equal(JSON.stringify(sumNoKeep).includes("stopped-how-secret.pdf"), false);
});

test("P0 follow-up (2): companion and Canvas expansion never restores stripped or unlinked sibling files", async () => {
  const { service, project, write } = makeProject("Followup2Companions");

  const taskMd = [
    "---",
    "id: PE-F2",
    "status: working",
    "created: 2026-12-18 12:00",
    "---",
    "",
    "# Companions",
    "",
    "## Ask · 2026-12-18 12:00",
    "",
    "Show ![a](../files/t/a.png), ![b](../files/t/b.png), ![c](../files/t/c.png), [page](../files/t/page.html), and ![sb](../files/shared/sb.png).",
    "> On the Canvas [Board](../files/t/board.penecho.json)",
    "> On the Canvas [EarlyBoard](../files/t/early-board.penecho.json)",
    "",
    "## [x] Work 1 · @claude · 1 min",
    "",
    "Done.",
    "",
    "### Logs",
    "",
    "Hidden [a-webp](../files/t/a.webp), [c-canvas](../files/t/c.penecho.json), [b-exp](../files/t/board.explorer.html), and [b-extra](../files/t/board+secret.diagram.json).",
    "",
    "[Details](../works/t/work-1.md)",
    "",
    "## [x] Work 2 · @claude · 1 min",
    "",
    "Plain.",
    "",
    "[Details](../works/t/work-2.md)",
    "",
  ].join("\n");

  const work1Md = [
    "---",
    "line: ../../lines/t.md",
    "step: Work 1",
    "---",
    "",
    "## Result",
    "",
    "Done.",
    "",
    "### Logs",
    "",
    "Hidden [early-exp](../../files/t/early-board.explorer.html).",
    "",
  ].join("\n");
  const work2Md = "---\nline: ../../lines/t.md\nstep: Work 2\n---\n\n## Result\n\nPlain.\n";

  const otherMd = [
    "---",
    "id: PE-F2B",
    "status: working",
    "created: 2026-12-18 12:01",
    "---",
    "",
    "# Other",
    "",
    "## [x] Work 1 · @claude",
    "",
    "Ok.",
    "",
    "### Logs",
    "",
    "Hidden [sb-canvas](../files/shared/sb.penecho.json).",
    "",
  ].join("\n");

  const assets = {
    "files/t/a.png": "PNG",
    "files/t/a.webp": "SECRET-WEBP",
    "files/t/b.png": "PNG",
    "files/t/b.webp": "UNLINKED-WEBP",
    "files/t/c.png": "PNG",
    "files/t/c.penecho.json": JSON.stringify({ version: 2, bundleVersion: 2, name: "C", assets: [] }),
    "files/t/c.diagram.json": "{}",
    "files/t/board.penecho.json": JSON.stringify({ version: 2, bundleVersion: 2, name: "B", assets: [] }),
    "files/t/board.png": "BP",
    "files/t/board.webp": "BW-UNLINKED",
    "files/t/board.diagram.json": "{}",
    "files/t/board.explorer.html": "<html><link rel='stylesheet' href='widget-secret.css'></html>",
    "files/t/widget-secret.css": ".secret{}",
    "files/t/board+secret.diagram.json": "{}",
    "files/t/early-board.penecho.json": JSON.stringify({ version: 2, bundleVersion: 2, name: "EB", assets: [] }),
    "files/t/early-board.png": "EBP",
    "files/t/early-board.explorer.html": "<html>SECRET</html>",
    "files/t/page.html": "<html><img src='pic-board.png'></html>",
    "files/t/pic-board.png": "PB",
    "files/t/pic-board.penecho.json": JSON.stringify({ version: 2, bundleVersion: 2, name: "PB", assets: [] }),
    "files/shared/sb.png": "SB",
    "files/shared/sb.penecho.json": JSON.stringify({ version: 2, bundleVersion: 2, name: "SB", assets: [] }),
  };

  write("lines/t.md", taskMd);
  write("works/t/work-1.md", work1Md);
  write("works/t/work-2.md", work2Md);
  write("lines/other.md", otherMd);
  for (const [rel, body] of Object.entries(assets)) write(rel, body);

  const state = service.stateOf(project);
  const names = ["lines/t.md", "lines/other.md", "works/t/work-1.md", "works/t/work-2.md", ...Object.keys(assets)];
  const read = rel => fs.readFileSync(path.join(project.docsPath, rel), "utf8");
  const expected = [
    "files/shared/sb.png",
    "files/t/a.png",
    "files/t/b.png",
    "files/t/board.diagram.json",
    "files/t/board.penecho.json",
    "files/t/board.png",
    "files/t/c.png",
    "files/t/early-board.penecho.json",
    "files/t/early-board.png",
    "files/t/page.html",
    "files/t/pic-board.png",
    "lines/other.md",
    "lines/t.md",
  ].sort();

  const kSync = scopeOf(state, names, read);
  const kAsync = await scopeOfAsync(state, names, read);
  const kSvcSync = syncScope(service, project);
  const kSvcAsync = await syncScopeAsync(service, project);

  assert.deepEqual([...kSync].sort(), expected, "scopeOf companion expansion respects guards");
  assert.deepEqual([...kAsync].sort(), expected, "scopeOfAsync companion expansion respects guards");
  assert.deepEqual([...kSvcSync].sort(), expected, "syncScope companion expansion respects guards");
  assert.deepEqual([...kSvcAsync].sort(), expected, "syncScopeAsync companion expansion respects guards");

  const cv = cloudView(state, kSync, { project });
  const cvAsync = await cloudViewAsync(state, kAsync, { project });
  assert.equal(JSON.stringify(cv), JSON.stringify(cvAsync));
  const cvJson = JSON.stringify(cv);
  for (const bad of ["a.webp", "b.webp", "c.penecho.json", "board.webp", "board.explorer.html", "widget-secret.css", "board+secret.diagram.json", "early-board.explorer.html", "pic-board.penecho.json", "sb.penecho.json"]) {
    assert.equal(cvJson.includes(bad), false, `cloudView omits blocked companion ${bad}`);
  }
  assert.equal(cvJson.includes("board.png"), true, "cloudView retains unstripped Canvas preview board.png");
});

test("P0 follow-up (3): nested hidden headings and nested/unclosed internal <details> do not leak", async () => {
  const { projectTaskBytes } = loadProjection();
  const { service, project, write } = makeProject("Followup3Nested");

  const taskMd = [
    "---",
    "id: PE-F3",
    "status: working",
    "created: 2026-12-18 12:00",
    "---",
    "",
    "# Nested Hidden Sections",
    "",
    "## Ask · 2026-12-18 12:00",
    "",
    "Check nesting.",
    "",
    "## [x] Work 1 · @claude · 1 min",
    "",
    "Visible start [ok-start](../files/t/ok-start.pdf).",
    "",
    "<details><summary>Run details</summary>",
    "<details><summary>Inner</summary>inner text</details>",
    "Leaked after inner [nested-details-secret](../files/t/nested-details-secret.pdf).",
    "</details>",
    "",
    "<details><summary>Logs</summary><!-- </details> -->Leaked after comment [comment-details-secret](../files/t/comment-details-secret.pdf).</details>",
    "",
    "<details><summary>Full solution</summary>Keep [solution-ok](../files/t/solution-ok.png).<details><summary>Commands</summary>Drop [inner-cmd-secret](../files/t/inner-cmd-secret.pdf).</details></details>",
    "",
    "```html",
    "<details><summary>Run details</summary>",
    "```",
    "",
    "Still visible [after-fence](../files/t/after-fence.png).",
    "",
    "### Logs",
    "",
    "#### Commands",
    "",
    "Secret cmd.",
    "",
    "#### More",
    "",
    "Leaked under More [nested-heading-secret](../files/t/nested-heading-secret.pdf).",
    "",
    "### Summary",
    "",
    "Visible after logs [after-logs](../files/t/after-logs.pdf).",
    "",
    "## [x] Work 2 · @claude · 1 min",
    "",
    "Before unclosed [ok-w2](../files/t/ok-w2.pdf).",
    "",
    "<details><summary>Run details</summary>",
    "Unclosed leak [unclosed-details-secret](../files/t/unclosed-details-secret.pdf).",
    "",
  ].join("\n");

  const keptFiles = [
    "files/t/ok-start.pdf",
    "files/t/solution-ok.png",
    "files/t/after-fence.png",
    "files/t/after-logs.pdf",
    "files/t/ok-w2.pdf",
  ];
  const secretFiles = [
    "files/t/nested-details-secret.pdf",
    "files/t/comment-details-secret.pdf",
    "files/t/inner-cmd-secret.pdf",
    "files/t/nested-heading-secret.pdf",
    "files/t/unclosed-details-secret.pdf",
  ];
  write("lines/t.md", taskMd);
  for (const rel of [...keptFiles, ...secretFiles]) write(rel, `DATA:${rel}`);

  const state = service.stateOf(project);
  const names = ["lines/t.md", ...keptFiles, ...secretFiles];
  const read = rel => fs.readFileSync(path.join(project.docsPath, rel), "utf8");
  const expected = [...keptFiles, "lines/t.md"].sort();

  const kSync = scopeOf(state, names, read);
  const kAsync = await scopeOfAsync(state, names, read);
  const kSvcSync = syncScope(service, project);
  const kSvcAsync = await syncScopeAsync(service, project);

  assert.deepEqual([...kSync].sort(), expected, "scopeOf excludes nested hidden sections");
  assert.deepEqual([...kAsync].sort(), expected, "scopeOfAsync excludes nested hidden sections");
  assert.deepEqual([...kSvcSync].sort(), expected, "syncScope excludes nested hidden sections");
  assert.deepEqual([...kSvcAsync].sort(), expected, "syncScopeAsync excludes nested hidden sections");

  const proj = projectTaskBytes("lines/t.md", taskMd, kSync).toString("utf8");
  for (const rel of secretFiles) assert.equal(proj.includes(path.posix.basename(rel)), false, `projected bytes omit ${rel}`);
  for (const rel of keptFiles) assert.equal(proj.includes(path.posix.basename(rel)), true, `projected bytes keep ${rel}`);

  const cv = cloudView(state, kSync, { project });
  const cvAsync = await cloudViewAsync(state, kAsync, { project });
  assert.equal(JSON.stringify(cv), JSON.stringify(cvAsync));
  for (const rel of secretFiles) assert.equal(JSON.stringify(cv).includes(path.posix.basename(rel)), false, `cloudView omits ${rel}`);

  // summaryOf (with and without keep) excludes unclosed-details-secret.pdf while counting ok-w2.pdf.
  const sumNoKeep = summaryOf(service, project, { state });
  const sumWithKeep = summaryOf(service, project, { state, keep:kSync });
  assert.equal(sumNoKeep.lines[0].lastWork.files, 1);
  assert.equal(sumWithKeep.lines[0].lastWork.files, 1);
});

test("P0/P1 follow-up (4, 6): context-aware HTML tokenizer skips script/template/rawtext/comments without losing real img/css/js", async () => {
  const { rawHtmlRefs, rawCssRefs } = loadProjection();

  const html = [
    "<!doctype html><html><head>",
    "<script>const txt=\"<style>x{background:url(secret.pdf)}</style>\";</script>",
    "<script>const html=\"<style>\";</script>",
    "<script><!-- const a = '<script></script>'; const b = '<img src=\"esc-secret.png\">'; --></script>",
    "<img src=\"a.png\">",
    "<script src=\"app.js\"></script>",
    "<link rel=\"stylesheet\" href=\"app.css\">",
    "<template><img src=\"tmpl.png\"><style>.x{background:url(tmpl-bg.png)}</style><script src=\"tmpl.js\"></script></template>",
    "<template><template><img src=\"tmpl-deep.png\"></template><img src=\"tmpl-mid.png\"></template>",
    "<template><script>const x=\"</template>\";</script><img src=\"tmpl-script.png\"></template>",
    "<img/src=\"slash.png\">",
    "<!--><img src=\"after-abrupt-comment.png\">",
    "<style type=\"text/plain\">body{background:url(plain-style.png)}</style>",
    "<style>body{content:\"url(css-str.png)\";background:url(real-bg.png)} @import 'imp.css';</style>",
    "</head><body>",
    "<iframe><img src=\"iframe-fb.png\"></iframe>",
    "<noscript><img src=\"noscript-fb.png\"></noscript>",
    "<svg><![CDATA[<img src=\"cdata-secret.png\">]]></svg>",
    "<textarea><img src=\"ta-secret.png\"></textarea>",
    "<title><img src=\"title-secret.png\"></title>",
    "<img src=\"b.png\">",
    "<template/><img src=\"after-unclosed-tmpl.png\">",
    "</body></html>",
  ].join("\n");

  assert.deepEqual([...rawHtmlRefs(html)].sort(), [
    "a.png",
    "after-abrupt-comment.png",
    "app.css",
    "app.js",
    "b.png",
    "imp.css",
    "real-bg.png",
    "slash.png",
  ]);
  assert.deepEqual([...rawCssRefs("/* url(c.png) */ .a{content:'url(s.png)';background:url(ok.png)} .b{my-url(no.png)}")], ["ok.png"]);

  const files = {
    "lines/h.md": "---\nid: PE-F4\nstatus: working\n---\n# H\n## Ask · 2026-12-18 12:00\n[page](../files/h/page.html)\n",
    "files/h/page.html": html,
    "files/h/a.png": "A",
    "files/h/after-abrupt-comment.png": "AC",
    "files/h/app.css": ".a{}",
    "files/h/app.js": "1",
    "files/h/b.png": "B",
    "files/h/imp.css": ".i{}",
    "files/h/real-bg.png": "BG",
    "files/h/slash.png": "SL",
    "files/h/secret.pdf": "NO",
    "files/h/esc-secret.png": "NO",
    "files/h/tmpl.png": "NO",
    "files/h/tmpl-bg.png": "NO",
    "files/h/tmpl.js": "NO",
    "files/h/tmpl-deep.png": "NO",
    "files/h/tmpl-mid.png": "NO",
    "files/h/tmpl-script.png": "NO",
    "files/h/plain-style.png": "NO",
    "files/h/css-str.png": "NO",
    "files/h/iframe-fb.png": "NO",
    "files/h/noscript-fb.png": "NO",
    "files/h/cdata-secret.png": "NO",
    "files/h/after-unclosed-tmpl.png": "NO",
  };
  const state = {
    format: 2, rev: "rf4",
    lines: [makeLine("h", { status: "working" })],
    backlog: [], landed: [], notes: [], pictures: [], files: [], artifacts: [], latestFiles: [],
    deleted: { lines: [], nodes: [], canvases: [], files: [], days: 7 },
  };
  const read = rel => files[rel];
  const expected = [
    "files/h/a.png",
    "files/h/after-abrupt-comment.png",
    "files/h/app.css",
    "files/h/app.js",
    "files/h/b.png",
    "files/h/imp.css",
    "files/h/page.html",
    "files/h/real-bg.png",
    "files/h/slash.png",
    "lines/h.md",
  ].sort();
  assert.deepEqual([...scopeOf(state, Object.keys(files), read)].sort(), expected, "scopeOf context-aware HTML deps");
  assert.deepEqual([...await scopeOfAsync(state, Object.keys(files), read)].sort(), expected, "scopeOfAsync context-aware HTML deps");
});

test("P1 follow-up (5): malformed 100k-char HTML tags and CSS parse in linear time without backtracking", async () => {
  const { rawHtmlRefs, rawCssRefs } = loadProjection();
  // Warm up JIT on tiny inputs.
  rawHtmlRefs("<img a><script a><style a>");
  rawCssRefs("url(a)");
  const htmlCases = [
    ["unterminated-attrs", "<img " + "a".repeat(100_000)],
    ["unterminated-spaced", "<img " + "a ".repeat(50_000)],
    ["unterminated-script", "<script " + "a".repeat(100_000)],
    ["unterminated-style", "<style " + "a".repeat(100_000)],
    ["unterminated-after-src", "<img src='x.png' " + "a".repeat(100_000)],
    ["unterminated-eq", "<img " + "x=".repeat(50_000)],
    ["unterminated-quote", "<img src=\"" + "a".repeat(100_000)],
  ];
  for (const [label, payload] of htmlCases) {
    const t0 = performance.now();
    const refs = rawHtmlRefs(payload);
    const ms = performance.now() - t0;
    assert.equal(refs.size, 0, `${label} yields no refs`);
    assert.ok(ms < 50, `${label} took ${ms.toFixed(1)} ms (expected < 50 ms)`);
  }
  const tCss = performance.now();
  const cssRefs = rawCssRefs("url(".repeat(50_000));
  const cssMs = performance.now() - tCss;
  assert.equal(cssRefs.size, 0, "malformed CSS yields no refs");
  assert.ok(cssMs < 50, `malformed CSS took ${cssMs.toFixed(1)} ms (expected < 50 ms)`);

  // Also verify through scopeOf and scopeOfAsync.
  const payload = "<img " + "a".repeat(100_000);
  const files = {
    "lines/m.md": "---\nid: PE-F5\nstatus: working\n---\n# M\n## Ask · 2026-12-18 12:00\n[bad](../files/m/bad.html)\n",
    "files/m/bad.html": payload,
  };
  const state = {
    format: 2, rev: "rf5",
    lines: [makeLine("m", { status: "working" })],
    backlog: [], landed: [], notes: [], pictures: [], files: [], artifacts: [], latestFiles: [],
    deleted: { lines: [], nodes: [], canvases: [], files: [], days: 7 },
  };
  const read = rel => files[rel];
  const t1 = performance.now();
  const kSync = scopeOf(state, Object.keys(files), read);
  const t2 = performance.now();
  const kAsync = await scopeOfAsync(state, Object.keys(files), read);
  const t3 = performance.now();
  assert.deepEqual([...kSync].sort(), ["files/m/bad.html", "lines/m.md"]);
  assert.deepEqual([...kAsync].sort(), ["files/m/bad.html", "lines/m.md"]);
  assert.ok(t2 - t1 < 50, `scopeOf malformed HTML took ${(t2 - t1).toFixed(1)} ms`);
  assert.ok(t3 - t2 < 50, `scopeOfAsync malformed HTML took ${(t3 - t2).toFixed(1)} ms`);

  // Also ensure unclosed <details> repetition and `x<y <details>` stay linear and safe.
  const { sanitizeStepBody } = loadProjection();
  const td = performance.now();
  const detOut = sanitizeStepBody("x<y <details><summary>Run details</summary>[s](../files/t/s.pdf)</details>\n" + "<details ".repeat(20_000));
  const detMs = performance.now() - td;
  assert.equal(detOut.includes("s.pdf"), false, "x<y before <details> does not bypass stripping");
  assert.ok(detMs < 100, `malformed <details> took ${detMs.toFixed(1)} ms`);
});

test("P2 follow-up (7): inline Markdown code links are excluded while adjacent and code-labeled links still sync", async () => {
  const { projectTaskBytes } = loadProjection();
  const { service, project, write } = makeProject("Followup7InlineCode");

  const taskMd = [
    "---",
    "id: PE-F7",
    "status: working",
    "created: 2026-12-18 12:00",
    "---",
    "",
    "# Inline Code",
    "",
    "## Ask · 2026-12-18 12:00",
    "",
    "Example `[example](../files/t/inline-secret.pdf)` and ``use `[ex2](../files/t/inline2-secret.pdf)` here``.",
    "Real [real](../files/t/real.pdf), [`labeled.pdf`](../files/t/labeled.pdf), and [report](../files/t/report.md).",
    "Unmatched `tick still keeps [after-tick](../files/t/after-tick.pdf).",
    "",
    "## [x] Work 1 · @claude · 1 min",
    "",
    "Done. Ignore `[inline-work](../files/t/inline-secret.pdf)`.",
    "",
    "[Details](../works/t/work-1.md)",
    "",
  ].join("\n");

  const work1Md = [
    "---",
    "line: ../../lines/t.md",
    "step: Work 1",
    "---",
    "",
    "## Result",
    "",
    "Run with `[res-inline](../../files/t/res-inline-secret.pdf)` or open [res-real](../../files/t/res-real.pdf).",
    "",
  ].join("\n");

  const reportMd = "# Report\n\nSee `[md-inline](md-inline-secret.pdf)` and ![fig](md-fig.png).\n";

  const keptFiles = [
    "files/t/real.pdf",
    "files/t/labeled.pdf",
    "files/t/report.md",
    "files/t/after-tick.pdf",
    "files/t/res-real.pdf",
    "files/t/md-fig.png",
  ];
  const secretFiles = [
    "files/t/inline-secret.pdf",
    "files/t/inline2-secret.pdf",
    "files/t/res-inline-secret.pdf",
    "files/t/md-inline-secret.pdf",
  ];
  write("lines/t.md", taskMd);
  write("works/t/work-1.md", work1Md);
  write("files/t/report.md", reportMd);
  for (const rel of [...keptFiles, ...secretFiles]) {
    if (rel !== "files/t/report.md") write(rel, `DATA:${rel}`);
  }

  const state = service.stateOf(project);
  const names = ["lines/t.md", "works/t/work-1.md", ...keptFiles, ...secretFiles];
  const read = rel => fs.readFileSync(path.join(project.docsPath, rel), "utf8");
  const expected = [...keptFiles, "lines/t.md"].sort();

  const kSync = scopeOf(state, names, read);
  const kAsync = await scopeOfAsync(state, names, read);
  const kSvcSync = syncScope(service, project);
  const kSvcAsync = await syncScopeAsync(service, project);

  assert.deepEqual([...kSync].sort(), expected, "scopeOf excludes inline-code links");
  assert.deepEqual([...kAsync].sort(), expected, "scopeOfAsync excludes inline-code links");
  assert.deepEqual([...kSvcSync].sort(), expected, "syncScope excludes inline-code links");
  assert.deepEqual([...kSvcAsync].sort(), expected, "syncScopeAsync excludes inline-code links");

  const proj = projectTaskBytes("lines/t.md", taskMd, kSync).toString("utf8");
  assert.equal(proj.includes("inline-secret.pdf"), false);
  assert.equal(proj.includes("inline2-secret.pdf"), false);
  assert.equal(proj.includes("real.pdf"), true);
  assert.equal(proj.includes("labeled.pdf"), true);

  const cv = cloudView(state, kSync, { project });
  const cvAsync = await cloudViewAsync(state, kAsync, { project });
  assert.equal(JSON.stringify(cv), JSON.stringify(cvAsync));
  for (const rel of secretFiles) assert.equal(JSON.stringify(cv).includes(path.posix.basename(rel)), false, `cloudView omits ${rel}`);

  // summaryOf (with and without keep) excludes inline-code links from lastWork counts.
  const sumNoKeep = summaryOf(service, project, { state });
  const sumWithKeep = summaryOf(service, project, { state, keep:kSync });
  assert.equal(sumNoKeep.lines[0].lastWork.files, 0);
  assert.equal(sumWithKeep.lines[0].lastWork.files, 0);
});
