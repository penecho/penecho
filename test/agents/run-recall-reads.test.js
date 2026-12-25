"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const Memory = require("../../modules/projects/memory.js");
const ProjectDocs = require("../../modules/projects/project-docs.js");
const { Service } = require("../../modules/lines/service.js");
const { lightState } = require("../../modules/projects/light-state.js");

function makeTmpDir(prefix) {
  const base = path.join(__dirname, "../../.tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  return fs.mkdtempSync(path.join(base, prefix));
}

function makeMemoryMd(decisions, facts = []) {
  return Memory.render({
    ...Memory.parse(Memory.initialMemory("Demo", "PE")),
    sections:{ Decisions:decisions, Facts:facts },
  });
}

test("Memory.parse records 1-based line numbers and citedLines returns text, id, date, tag, and line", () => {
  const md = makeMemoryMd(
    [
      "Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress and skips completed steps. (PE-1911, 2026-12-10)",
      "Owner: \"the top bar should never be covered\" — open below the top bar. (PE-1552, 2026-12-03)",
    ],
    [
      "Deep links: dsh has only dsh://open (PE-66/71/72, 2026-11-07)",
      "Never run bare node --test in this repo (2026-12-09)",
    ],
  );
  const rawLines = md.split("\n");
  const parsed = Memory.parse(md);
  assert.ok(parsed.found);
  assert.ok(parsed.lineNumbers, "parse exposes 1-based lineNumbers per section");

  const d1Line = rawLines.findIndex(l => l.includes("PE-1911")) + 1;
  const d2Line = rawLines.findIndex(l => l.includes("PE-1552")) + 1;
  const f1Line = rawLines.findIndex(l => l.includes("PE-66/71/72")) + 1;
  const f2Line = rawLines.findIndex(l => l.includes("2026-12-09")) + 1;
  assert.deepEqual(parsed.lineNumbers.Decisions, [d1Line, d2Line]);
  assert.deepEqual(parsed.lineNumbers.Facts, [f1Line, f2Line]);

  const cited = Memory.citedLines(parsed, "carries on from saved progress; D2; F1; bare node --test");
  assert.equal(cited.length, 4);
  assert.deepEqual(
    cited.map(c => ({ id:c.id, date:c.date, line:c.line, tag:c.tag, section:c.section })),
    [
      { id:"PE-1911", date:"2026-12-10", line:d1Line, tag:"D1", section:"Decisions" },
      { id:"PE-1552", date:"2026-12-03", line:d2Line, tag:"D2", section:"Decisions" },
      { id:"PE-66/71/72", date:"2026-11-07", line:f1Line, tag:"F1", section:"Facts" },
      { id:"", date:"2026-12-09", line:f2Line, tag:"F2", section:"Facts" },
    ],
  );
  assert.match(cited[0].text, /carries on from saved progress/);
  assert.equal(cited[0].key, Memory.lineKey(cited[0].text));
});

test("ProjectDocs.recordWork returns memoryUsed entries and docRecords with titles, and stays idempotent on repeat", t => {
  const dir = makeTmpDir("recall-docs-");
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));

  const md = makeMemoryMd([
    "Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress. (PE-1911, 2026-12-10)",
    "Owner: PenEcho design system forbids decorative left vertical accent bars. (PE-1984, 2026-12-10)",
  ]);
  fs.writeFileSync(path.join(dir, "MEMORY.md"), md);
  fs.mkdirSync(path.join(dir, "docs"), { recursive:true });
  fs.mkdirSync(path.join(dir, "runbooks"), { recursive:true });
  fs.writeFileSync(path.join(dir, "docs/workflow-architecture-v2.md"), "# PenEcho Workflow Architecture v2\n\nDetails.\n");
  fs.writeFileSync(path.join(dir, "runbooks/deploy_cloud.md"), "No heading here, fallback to stem.\n");

  const expectedLine = md.split("\n").findIndex(l => l.includes("PE-1911")) + 1;
  const rows = [
    { verb:"Read", target:path.join(dir, "docs/workflow-architecture-v2.md") },
    { verb:"Read", target:path.join(dir, "runbooks/deploy_cloud.md") },
    { verb:"Read", target:path.join(dir, "MEMORY.md") },
  ];

  const first = ProjectDocs.recordWork(dir, {
    work:"demo-line/work-1",
    rows,
    used:"carries on from saved progress",
    workdir:dir,
    now:Date.parse("2026-12-13T09:00:00Z"),
  });
  assert.ok(first.read.includes("MEMORY.md"));
  assert.ok(first.read.includes("docs/workflow-architecture-v2.md"));
  assert.ok(first.read.includes("runbooks/deploy_cloud.md"));
  assert.equal(first.memoryUsed.length, 1);
  assert.equal(first.memoryUsed[0].id, "PE-1911");
  assert.equal(first.memoryUsed[0].date, "2026-12-10");
  assert.equal(first.memoryUsed[0].line, expectedLine);
  assert.equal(first.memoryUsed[0].section, "Decisions");
  assert.equal(first.memoryUsed[0].tag, "D1");
  assert.match(first.memoryUsed[0].text, /carries on from saved progress/);
  assert.deepEqual(first.docRecords, [
    { path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" },
    { path:"runbooks/deploy_cloud.md", title:"deploy_cloud" },
  ]);

  // Repeat call for the same work does not double-count doc-refs.json, but still returns full recall records.
  const second = ProjectDocs.recordWork(dir, {
    work:"demo-line/work-1",
    rows,
    used:"carries on from saved progress",
    workdir:dir,
    now:Date.parse("2026-12-13T09:00:00Z"),
  });
  assert.equal(second.again, true);
  assert.deepEqual(second.memoryUsed, first.memoryUsed);
  assert.deepEqual(second.docRecords, first.docRecords);

  const refs = JSON.parse(fs.readFileSync(path.join(dir, ".penecho", "doc-refs.json"), "utf8"));
  assert.equal(refs.days["2026-12-13"]["docs/workflow-architecture-v2.md"], 1);
  assert.equal(refs.lines["2026-12-13"][first.memoryUsed[0].key], 1);
});

test("Service.closeDetail persists memoryUsed and docReads in work frontmatter and exposes them in lineFrom and lightState", async t => {
  const root = makeTmpDir("recall-service-");
  const stateDir = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });

  const agents = { available:() => [{ id:"antigravity", available:true }], get:id => ({ id, available:true }) };
  const service = new Service({ directory:stateDir, agents, autoWatch:false });
  t.after(() => {
    try { service.close?.(); } catch {}
    fs.rmSync(root, { recursive:true, force:true });
  });

  const project = service.store.create({ name:"Demo", docsPath });
  const memMd = makeMemoryMd([
    "Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress and skips completed steps. (PE-1911, 2026-12-10)",
    "Owner: \"the top bar should never be covered\" — dialogs open below the top bar. (PE-1552, 2026-12-03)",
  ]);
  fs.mkdirSync(path.join(docsPath, "docs"), { recursive:true });
  fs.writeFileSync(path.join(docsPath, "MEMORY.md"), memMd);
  fs.writeFileSync(path.join(docsPath, "docs/workflow-architecture-v2.md"), "# PenEcho Workflow Architecture v2\n\nBody.\n");
  fs.writeFileSync(path.join(docsPath, "docs/removed-later.md"), "# Temporary Spec\n\nWill be deleted.\n");
  const { slug } = await service.createTopic(project, {
    text:"If the model switches halfway, do completed steps rerun?",
    title:"Model switch resume",
    kinds:["ask", "work"],
    agent:"antigravity",
    start:false,
  });

  const savedText = "Keep local tests isolated. (2026-12-14)";
  let output;
  assert.equal(Memory.main(["add", "Facts", savedText], { file:path.join(docsPath, "MEMORY.md"), out:s => { output = s; } }), 0);
  service.activity.add(project, slug, { step:"work-1", kind:"tool", verb:"Ran", target:Memory.commandFor(docsPath) + " add Facts '" + savedText + "'", state:"done", output });
  // Record Read activity for both project docs under work-1.
  service.activity.add(project, slug, { step:"work-1", kind:"tool", verb:"Read", target:path.join(docsPath, "docs/workflow-architecture-v2.md"), state:"done" });
  service.activity.add(project, slug, { step:"work-1", kind:"tool", verb:"Read", target:path.join(docsPath, "docs/removed-later.md"), state:"done" });

  const reply = [
    "No, completed steps are skipped and the replacement model resumes from saved progress.",
    '<!-- penecho: used="carries on from saved progress" -->',
    '<!-- penecho: used="top bar should never be covered" -->',
  ].join("\n\n");

  const wrote = await service.closeDetail(project, slug, "work-1", {
    result:reply,
    workdir:docsPath,
    who:"antigravity",
  });
  assert.equal(wrote, true);

  // Mark Work 1 done in the line markdown.
  const lineRel = `lines/${slug}.md`;
  service.store.writeText(project, lineRel, service.store.readText(project, lineRel).text.replace("[ ]", "[x]"));

  const scan = service.store.scan(project);
  const topic = scan.topics.find(x => x.slug === slug);
  const line = service.lineFrom(project, topic);
  const w1 = line.stations.find(s => s.id === "work-1");
  assert.ok(w1, "work-1 station exists");
  assert.equal(w1.memorySaved[0].text, savedText);
  assert.equal(w1.memorySaved[0].action, "added");
  assert.ok(Array.isArray(w1.memoryUsed) && w1.memoryUsed.length === 2, "work-1 exposes both matched MEMORY.md entries");
  assert.equal(w1.memoryUsed[0].id, "PE-1911");
  assert.equal(w1.memoryUsed[0].date, "2026-12-10");
  assert.equal(w1.memoryUsed[0].line, memMd.split("\n").findIndex(l => l.includes("PE-1911")) + 1);
  assert.match(w1.memoryUsed[0].text, /carries on from saved progress/);
  assert.equal(w1.memoryUsed[1].id, "PE-1552");

  assert.deepEqual(w1.docReads, [
    { path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" },
    { path:"docs/removed-later.md", title:"Temporary Spec" },
  ]);
  assert.ok(w1.docsRead.includes("MEMORY.md"));
  assert.ok(w1.docsRead.includes("docs/workflow-architecture-v2.md"));

  // Verify lightState includes referenced docReads in files for an open line even when project is large/light.
  const fakeLargeFiles = [
    ...Array.from({ length:650 }, (_, i) => ({ path:`files/other/file-${i}.txt`, mtime:1, size:10 })),
    { path:"MEMORY.md", mtime:1, size:100 },
    { path:"docs/workflow-architecture-v2.md", mtime:1, size:100 },
  ];
  const ls = lightState(
    { project:{ id:project.id, code:"/tmp/code" }, lines:[line], landed:[], backlog:[], files:fakeLargeFiles, artifacts:[], tokens:{} },
    { full:[line.id], parts:[] },
  );
  const lightPaths = new Set((ls.lineFiles || ls.files || []).map(f => f.path));
  assert.ok(lightPaths.has("docs/workflow-architecture-v2.md"), "lightState keeps existing referenced doc in lineFiles");
  assert.ok(lightPaths.has("MEMORY.md"), "lightState keeps MEMORY.md in lineFiles when memoryUsed is present");
  assert.ok(!lightPaths.has("docs/removed-later.md"), "lightState omits removed doc so UI can detect removed state");
});

function loadRecallUi({ line, files = [], docsByPath = {}, zh = false } = {}) {
  for (const s of line.stations || []) { s.pictures ||= []; s.files ||= []; s.refers ||= []; }
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files, pictures:[] };
  const S = { route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  let isZh = zh;
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s).replace(/["\\]/g, "\\$&") },
    S, ACT, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Run", note:"Note", canvas:"Canvas" },
    SEND:{},
    linesIsZh:() => isZh,
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc,
    texInline:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    renderMd:(md) => `<div class="md-rendered">${esc(md)}</div>`,
    nodeTools:() => "",
    deleteTool:() => "",
    stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code" }[id] || id || "Agent" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:(p, rel) => (p?.files || []).find(f => f.path === rel) || null,
    listsFiles:() => true,
    fileUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    copyText:() => {},
    api:async () => ({ ok:true }),
    act:async () => ({ ok:true }),
    toast:() => {},
    renderRail:() => {},
    loadState:async () => {},
    loadDoc:async (_p, rel) => {
      if (!(rel in docsByPath)) {
        const err = new Error("That file is not in the docs folder.");
        err.code = "NOT_FOUND";
        err.status = 404;
        throw err;
      }
      const md = docsByPath[rel];
      return { id:rel, path:rel, md, title:(md.match(/^#\s+(.+)$/m) || [])[1] || rel.split("/").pop() };
    },
    docById:() => null,
    openQuestions:() => [],
    isPinned:() => false,
    lineState:() => line.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || {},
    stateChip:() => "",
    projectsToggleHTML:() => "",
    chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }],
    can:() => true,
    canRate:s => Boolean(s && s.kind === "work" && s.state === "done"),
    branchChip:() => "",
    canvasByPath:() => null,
    pptDownloadButton:() => "",
    picturePreview:() => "",
    FILE_ICON:() => "doc",
    nodeIcon:() => "",
    stepLabel:s => String(s?.label || s?.id || "Run 1").replace(/^Work(?=$|\s+\d+$)/, "Run"),
    reducedMotion:() => true,
    flPreviewMount:() => {},
    paLineChipHTML:() => "",
    paLineHTML:() => "",
    subLinesOf:() => [],
    composerHTML:() => '<form class="composer"><textarea class="cmp-input"></textarea></form>',
    syncComposer:() => {},
    wireComposers:() => {},
    mountLineBrowser:() => {},
    unmountLineBrowser:() => {},
    attachPanelOutsideClose:() => {},
    detachPanelOutsideClose:() => {},
    pollActivity:() => {},
    syncHash:() => {},
    render:() => {},
    nextToReview:() => null,
    toReview:() => false,
    canMarkReviewed:() => false,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), context);
  const paint = () => {
    const view = document.querySelector("#view");
    if (!view.querySelector("#linePage")) view.innerHTML = context.lineHTML(proj, S.route);
    context.paintLineLifecycle(proj, line);
  };
  return { document, window, S, ACT, proj, context, paint, setZh:v => { isZh = v; } };
}

test("Result page renders recall bar below action bar and above Suggested next in EN and ZH, with 0-token phrase extraction", () => {
  const line = {
    id:"resume-check",
    slug:"resume-check",
    title:"Do steps rerun after a model switch",
    status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"If the model changes halfway, will finished steps rerun?" },
      {
        id:"work-1", kind:"work", state:"done", agent:"antigravity", label:"Run 1",
        out:"No, they don't rerun. The replacement carries on from saved progress.",
        next:[{ label:"Open the workflow doc", ask:"Open PenEcho Workflow Architecture v2." }],
        memoryUsed:[{
          key:"abc123def456", id:"PE-1911", date:"2026-12-10", line:65, section:"Decisions", tag:"D35",
          text:"Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress and skips completed steps. (PE-1911, 2026-12-10)",
        }],
        docReads:[{ path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" }],
        docsRead:["MEMORY.md", "docs/workflow-architecture-v2.md"],
      },
    ],
  };
  const ui = loadRecallUi({
    line,
    files:[
      { path:"MEMORY.md", mtime:1, size:100 },
      { path:"docs/workflow-architecture-v2.md", mtime:1, size:200 },
    ],
  });
  ui.paint();

  const res = ui.document.querySelector("#lt-task-ask-1 .lt-res");
  assert.ok(res, "result block rendered");
  const actBar = res.querySelector(".lt-act-bar");
  const rc = res.querySelector(".rc");
  const nextSec = ui.document.querySelector("#lpNext");
  assert.ok(actBar && rc && nextSec, "action bar, recall bar, and Suggested next are all present");
  const ordered = [...ui.document.querySelectorAll(".lt-act-bar, .rc, #lpNext")];
  assert.deepEqual(ordered, [actBar, rc, nextSec], "recall bar appears after action bar and before Suggested next");

  const memSeg = rc.querySelector(".rc-seg.mem");
  const docSeg = rc.querySelector(".rc-seg.doc");
  assert.ok(memSeg && docSeg, "both memory and doc segments rendered");
  assert.match(memSeg.textContent, /Recalled/);
  assert.match(rc.querySelector(".rc-sheet").textContent, /Recalled memories/);
  assert.match(memSeg.textContent, /carries on from saved progress/i);
  assert.match(docSeg.textContent, /Read/);
  assert.match(docSeg.textContent, /PenEcho Workflow Architecture v2/);
  assert.match(rc.querySelector(".rc-sheet").textContent, /PE-1911 · 2026-12-10/);
  assert.match(rc.querySelector(".rc-sheet").textContent, /MEMORY\.md line\s+65/);
  assert.match(rc.querySelector(".rc-foot").textContent, /Recorded locally · 0 extra tokens/);

  // Switch to ZH and re-paint.
  ui.setZh(true);
  ui.paint();
  const rcZh = ui.document.querySelector("#lt-task-ask-1 .rc");
  assert.match(rcZh.querySelector(".rc-seg.mem").textContent, /记得你说过/);
  assert.match(rcZh.querySelector(".rc-seg.doc").textContent, /读了/);
  assert.match(rcZh.querySelector(".rc-sheet").textContent, /你的记忆/);
  assert.match(rcZh.querySelector(".rc-sheet").textContent, /项目文档/);
  assert.match(rcZh.querySelector(".rc-sheet").textContent, /MEMORY\.md 第\s+65\s+行/);
  assert.match(rcZh.querySelector(".rc-foot").textContent, /本地自动记录 · 0 额外 Token/);
});

test("Result page handles memory-only, docs-only (including legacy docsRead), many items (+N badge), removed doc, and empty state", () => {
  // 1. Empty state (even if MEMORY.md was read without any cited entry) -> renders nothing.
  const emptyLine = {
    id:"empty-line", slug:"empty-line", title:"Rename task", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Rename this task" },
      { id:"work-1", kind:"work", state:"done", agent:"antigravity", out:"Done.", docsRead:["MEMORY.md"] },
    ],
  };
  const emptyUi = loadRecallUi({ line:emptyLine, files:[{ path:"MEMORY.md", mtime:1, size:10 }] });
  emptyUi.paint();
  assert.equal(emptyUi.document.querySelector(".rc"), null, "empty state renders no recall bar at all");

  // 2. Legacy docs-only run (only docsRead CSV, no docReads metadata).
  const legacyLine = {
    id:"legacy-docs", slug:"legacy-docs", title:"Helper matching", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Where does helper matching run?" },
      { id:"work-1", kind:"work", state:"done", agent:"antigravity", out:"In local SQLite.", docsRead:["MEMORY.md", "docs/local-helper-matching.md"] },
    ],
  };
  const legacyUi = loadRecallUi({ line:legacyLine, files:[{ path:"docs/local-helper-matching.md", mtime:1, size:100 }] });
  legacyUi.paint();
  assert.equal(legacyUi.document.querySelector(".rc-seg.mem"), null, "docs-only has no memory segment");
  const legacyDoc = legacyUi.document.querySelector(".rc-seg.doc");
  assert.ok(legacyDoc, "legacy docsRead still renders doc segment");
  assert.match(legacyDoc.textContent, /local helper matching/i);

  // 3. Many items (2 memories + 4 docs, 1 removed) -> overflow badge + removed doc sorted last & disabled.
  const lotLine = {
    id:"lot-line", slug:"lot-line", title:"Before iPad joins", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"What should we confirm first?" },
      {
        id:"work-1", kind:"work", state:"done", agent:"antigravity", out:"Confirm three things first.",
        memoryUsed:[
          { key:"k1", id:"PE-1911", date:"2026-12-10", line:65, text:"Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress. (PE-1911, 2026-12-10)" },
          { key:"k2", id:"PE-1552", date:"2026-12-03", line:51, text:'Owner: "the top bar should never be covered" — open below the top bar. (PE-1552, 2026-12-03)' },
        ],
        docReads:[
          { path:"docs/embedded-browser.md", title:"PenEcho Embedded Browser Guide" },
          { path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" },
          { path:"docs/local-helper-matching.md", title:"Local SQLite Helper Matching" },
          { path:"docs/ipad-features.md", title:"PenEcho for iPad" },
        ],
      },
    ],
  };
  const lotUi = loadRecallUi({
    line:lotLine,
    files:[
      { path:"MEMORY.md", mtime:1, size:100 },
      { path:"docs/workflow-architecture-v2.md", mtime:1, size:100 },
      { path:"docs/local-helper-matching.md", mtime:1, size:100 },
      { path:"docs/ipad-features.md", mtime:1, size:100 },
      // docs/embedded-browser.md intentionally absent -> removed!
    ],
  });
  lotUi.paint();
  const rc = lotUi.document.querySelector(".rc");
  const more = rc.querySelector(".rc-more");
  assert.ok(more, "many items shows overflow badge");
  assert.match(more.querySelector(".m").textContent, /1/);
  assert.match(more.querySelector(".d").textContent, /3/);

  const memItems = rc.querySelectorAll(".rc-grp.mem .rc-it");
  const docItems = rc.querySelectorAll(".rc-grp.doc .rc-it");
  assert.equal(memItems.length, 2, "detail sheet lists both memories");
  assert.equal(docItems.length, 4, "detail sheet lists all 4 docs");
  const lastDoc = docItems[docItems.length - 1];
  assert.ok(lastDoc.classList.contains("is-gone"), "removed doc is sorted last and marked is-gone");
  assert.match(lastDoc.textContent, /Removed/);
  assert.ok(lastDoc.querySelector(".rc-why"), "removed doc explains why it cannot be opened");
  assert.equal(lastDoc.querySelector(".rc-act").getAttribute("aria-disabled"), "true");
});

test("Recall sheet toggles open/close and View in memory / Open doc open the side reader pane with highlighted line and Esc support", async () => {
  const memMd = [
    "---",
    "project: PenEcho",
    "---",
    "## Decisions",
    "",
    '- Owner: "Line Archive must be user manually clicked" (PE-1526, 2026-12-03)',
    "- Owner: another newly inserted line shifted things down (PE-2050, 2026-12-12)",
    "- Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress. (PE-1911, 2026-12-10)",
    "- Owner: PenEcho design system forbids decorative left vertical accent bars. (PE-1984, 2026-12-10)",
  ].join("\n");
  const wfMd = "# PenEcho Workflow Architecture v2\n\nCore thesis paragraph.\n";

  const line = {
    id:"reader-test", slug:"reader-test", title:"Reader test", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Test reader" },
      {
        id:"work-1", kind:"work", state:"done", agent:"antigravity", out:"Answer text.",
        memoryUsed:[{
          key:"k1", id:"PE-1911", date:"2026-12-10", line:7, // Note: line shifted from 7 to 8 after MEMORY.md edit!
          text:"Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress. (PE-1911, 2026-12-10)",
        }],
        docReads:[{ path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" }],
      },
    ],
  };
  const ui = loadRecallUi({
    line,
    files:[
      { path:"MEMORY.md", mtime:1, size:200 },
      { path:"docs/workflow-architecture-v2.md", mtime:1, size:200 },
    ],
    docsByPath:{
      "MEMORY.md":memMd,
      "docs/workflow-architecture-v2.md":wfMd,
    },
  });
  ui.paint();

  // Click memory segment -> expands sheet.
  const memSeg = ui.document.querySelector(".rc-seg.mem");
  ui.ACT["rc-seg"](memSeg);
  assert.ok(ui.document.querySelector(".rc").classList.contains("is-open"), "clicking segment opens detail sheet");
  assert.equal(ui.document.querySelector(".rc-seg.mem").getAttribute("aria-expanded"), "true");

  // Click View in memory -> opens side reader pane and highlights the shifted line (line 8).
  const openMemBtn = ui.document.querySelector("[data-act='rc-open-mem']");
  assert.ok(openMemBtn, "View in memory button exists");
  await ui.ACT["rc-open-mem"](openMemBtn);
  const panel = ui.document.querySelector("#lpPanel");
  assert.equal(panel.hidden, false, "side reader panel opens");
  assert.ok(panel.classList.contains("is-recall-reader"), "panel carries is-recall-reader class");
  const hitRow = panel.querySelector(".rd-ln.is-hit");
  assert.ok(hitRow, "MEMORY.md reader highlights matched line");
  assert.equal(hitRow.querySelector(".mono").textContent.trim(), "8", "shifted line number is resolved to current line 8");
  assert.match(hitRow.textContent, /carries on from saved progress/);

  // Click Open doc -> switches reader pane to doc preview.
  const openDocBtn = ui.document.querySelector("[data-act='rc-open-doc']");
  await ui.ACT["rc-open-doc"](openDocBtn);
  assert.match(panel.querySelector(".rc-rd-t").textContent, /PenEcho Workflow Architecture v2/);
  assert.match(panel.querySelector(".rc-rd-b").textContent, /Core thesis paragraph/);

  // First Escape closes reader pane; second Escape collapses the detail sheet.
  assert.equal(ui.context.handleRecallEscape(), true, "first Esc closes recall reader pane");
  assert.equal(panel.hidden, true, "reader pane is hidden after Esc");
  assert.ok(ui.document.querySelector(".rc").classList.contains("is-open"), "sheet stays open after closing reader pane");

  assert.equal(ui.context.handleRecallEscape(), true, "second Esc collapses open recall sheet");
  assert.equal(ui.document.querySelector(".rc").classList.contains("is-open"), false, "sheet collapsed after second Esc");
});

// ---- Step 3 hardening (D1–D6 from recall-bar-spec.md) ----

function recallLine(overrides = {}) {
  return {
    id:"PE-2203", slug:"reader-hardening", title:"Hardening", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Test" },
      {
        id:"work-1", kind:"work", state:"done", agent:"antigravity", out:"Answer.",
        memoryUsed:[{ key:"k1", id:"PE-1911", date:"2026-12-10", line:7, text:"Owner: the replacement carries on from saved progress. (PE-1911, 2026-12-10)" }],
        docReads:[{ path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" }],
        ...overrides,
      },
    ],
  };
}

test("D1: light-mode project matches the open Line by id (not slug), trusts an empty files list, and clears a stale missing mark", () => {
  const line = recallLine();
  const ui = loadRecallUi({ line, files:[] });
  ui.context.listsFiles = () => false;
  const p = { id:"p1", files:[], partial:"light", openLines:["PE-2203"] };
  assert.equal(ui.context.rcDocIsGone(p, line, "docs/workflow-architecture-v2.md"), true, "doc missing from a trusted light list is gone");
  const notOpen = { id:"p1", files:[], partial:"light", openLines:["PE-9999"] };
  assert.equal(ui.context.rcDocIsGone(notOpen, line, "docs/workflow-architecture-v2.md"), false, "untrusted light list never claims removal");

  vm.runInContext('LINE_LIFE.missingDocs.set("p1:docs/workflow-architecture-v2.md", "r1")', ui.context);
  const stale = { id:"p1", rev:"r1", files:[{ path:"docs/workflow-architecture-v2.md" }], partial:"light", openLines:["PE-2203"] };
  assert.equal(ui.context.rcDocIsGone(stale, line, "docs/workflow-architecture-v2.md"), true, "a 404 beats the file list it was seen against");
  const back = { ...stale, rev:"r2" };
  assert.equal(ui.context.rcDocIsGone(back, line, "docs/workflow-architecture-v2.md"), false, "recreated doc is no longer gone");
  assert.equal(vm.runInContext('LINE_LIFE.missingDocs.has("p1:docs/workflow-architecture-v2.md")', ui.context), false, "missing mark cleared");
});

test("D2: closeDetail keeps both the live used marks and the used marks inside the final result", async t => {
  const root = makeTmpDir("recall-d2-");
  const stateDir = path.join(root, "state"), docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  const agents = { available:() => [{ id:"antigravity", available:true }], get:id => ({ id, available:true }) };
  const service = new Service({ directory:stateDir, agents, autoWatch:false });
  t.after(() => { try { service.close?.(); } catch {} fs.rmSync(root, { recursive:true, force:true }); });
  const project = service.store.create({ name:"Demo", docsPath });
  fs.writeFileSync(path.join(docsPath, "MEMORY.md"), makeMemoryMd([
    "Owner: the replacement carries on from saved progress and skips completed steps. (PE-1911, 2026-12-10)",
    "Owner: \"the top bar should never be covered\" — dialogs open below the top bar. (PE-1552, 2026-12-03)",
  ]));
  const { slug } = await service.createTopic(project, { text:"Q?", title:"Merge used", kinds:["ask", "work"], agent:"antigravity", start:false });
  await service.closeDetail(project, slug, "work-1", {
    result:'Answer.\n\n<!-- penecho: used="top bar should never be covered" -->',
    used:"carries on from saved progress",
    workdir:docsPath,
    who:"antigravity",
  });
  const rel = `lines/${slug}.md`;
  service.store.writeText(project, rel, service.store.readText(project, rel).text.replace("[ ]", "[x]"));
  const topic = service.store.scan(project).topics.find(x => x.slug === slug);
  const w1 = service.lineFrom(project, topic).stations.find(s => s.id === "work-1");
  assert.deepEqual((w1.memoryUsed || []).map(m => m.id), ["PE-1911", "PE-1552"]);
});

test("D3: Esc is left alone off the Line page, under a modal, and for another Line's open sheet", () => {
  const line = recallLine();
  const ui = loadRecallUi({ line, files:[{ path:"docs/workflow-architecture-v2.md" }] });
  ui.paint();
  ui.ACT["rc-toggle"](ui.document.querySelector(".rc-chev"));
  assert.ok(ui.document.querySelector(".rc").classList.contains("is-open"));
  const press = () => {
    const ev = new ui.window.Event("keydown", { bubbles:true, cancelable:true });
    ev.key = "Escape";
    ui.document.dispatchEvent(ev);
    return ev.defaultPrevented;
  };

  ui.S.route = { view:"home" };
  assert.equal(press(), false, "home view: Esc not taken");
  ui.S.route = { view:"line", line:line.id };

  ui.document.body.insertAdjacentHTML("beforeend", '<div id="lightbox"></div>');
  assert.equal(press(), false, "lightbox open: Esc not taken");
  ui.document.querySelector("#lightbox").hidden = true;

  ui.document.body.insertAdjacentHTML("beforeend", "<dialog open></dialog>");
  assert.equal(press(), false, "dialog open: Esc not taken");
  ui.document.querySelector("dialog").remove();

  ui.S.panelPopped = true;
  assert.equal(press(), false, "popped panel: Esc belongs to main.js");
  ui.S.panelPopped = false;
  assert.ok(ui.document.querySelector(".rc").classList.contains("is-open"), "sheet untouched by guarded presses");

  // Another Line's sheet is not this Line's business.
  vm.runInContext('LINE_LIFE.recallOpen.clear(); LINE_LIFE.recallOpen.add("other-line:work-1")', ui.context);
  assert.equal(ui.context.handleRecallEscape(), false, "other Line's open sheet does not swallow Esc");
  assert.equal(vm.runInContext('LINE_LIFE.recallOpen.has("other-line:work-1")', ui.context), true);

  vm.runInContext('LINE_LIFE.recallOpen.add("PE-2203:work-1")', ui.context);
  assert.equal(press(), true, "own Line sheet: Esc collapses it");
  assert.equal(vm.runInContext('LINE_LIFE.recallOpen.has("PE-2203:work-1")', ui.context), false);
});

test("D4: unmountLine disconnects the recall resize observer, and narrow desktop windows keep the reader under the top bar", () => {
  const line = recallLine();
  const ui = loadRecallUi({ line, files:[{ path:"docs/workflow-architecture-v2.md" }] });
  let disconnected = 0;
  ui.context.ResizeObserver = class { observe() {} disconnect() { disconnected++; } };
  ui.paint();
  assert.ok(vm.runInContext("rcObservedHost", ui.context), "observer attached while the Line is shown");
  ui.context.unmountLine();
  assert.equal(disconnected, 1, "observer disconnected on unmount");
  assert.equal(vm.runInContext("rcObservedHost", ui.context), null);

  const css = require("../helpers/source.js").source("apps/web/lines/line.css");
  const block = css.slice(css.indexOf("@media (max-width: 860px) {\n  .lp.has-panel {"));
  const end = block.indexOf("\n}\n");
  assert.match(block.slice(0, end), /html\[data-desktop\] \.lp\.has-panel#linePage > \.lp-panel\.is-recall-reader \{[^}]*grid-area: main;[^}]*max-height: none;/, "data-desktop reader sits in the main area at ≤860px");
});

test("D5: an unchanged recall row is not rebuilt, and rc-toggle keeps keyboard focus on the button pressed", () => {
  const line = recallLine();
  const ui = loadRecallUi({ line, files:[{ path:"docs/workflow-architecture-v2.md" }] });
  ui.paint();
  const rc = ui.document.querySelector(".rc");
  const row = rc.querySelector(".rc-row");
  const proto = Object.getPrototypeOf(row);
  let owner = proto; while (owner && !Object.getOwnPropertyDescriptor(owner, "innerHTML")) owner = Object.getPrototypeOf(owner);
  const desc = Object.getOwnPropertyDescriptor(owner, "innerHTML");
  let writes = 0;
  Object.defineProperty(row, "innerHTML", { configurable:true, get() { return desc.get.call(this); }, set(v) { writes++; desc.set.call(this, v); } });
  Object.defineProperty(row, "clientWidth", { configurable:true, get:() => 900 });
  Object.defineProperty(row, "scrollWidth", { configurable:true, get:() => 400 });
  ui.context.fitRecallRow(rc);
  const first = writes;
  assert.ok(first >= 1, "first fit writes the row");
  ui.context.fitRecallRow(rc);
  ui.context.fitRecallRow(rc);
  assert.equal(writes, first, "same width and state: no rewrite");

  // A feed repaint (morph) with the same recall items keeps the fitted section, so the row is not rebuilt.
  const fittedFirst = row.firstElementChild;
  rc.dataset.lead = "off";
  const holder = ui.document.createElement("div");
  holder.innerHTML = rc.outerHTML.replace(/ data-lead="[^"]*"/, "");
  holder.querySelector(".rc-row").innerHTML = "<span>unfitted</span>";
  holder.querySelector(".rc-row").removeAttribute("data-fit-sig");
  ui.context.morphNode(rc, holder.firstElementChild);
  assert.equal(row.firstElementChild, fittedFirst, "morph keeps the fitted row");
  assert.equal(rc.dataset.lead, "off", "morph keeps the fitted lead state");
  ui.context.fitRecallRow(rc);
  assert.equal(writes, first, "no rewrite after an unchanged morph");

  let focused = null;
  ui.window.HTMLElement.prototype.focus = function () { focused = this; };
  ui.ACT["rc-toggle"](ui.document.querySelector(".rc-chev"));
  assert.ok(focused && focused.classList.contains("rc-chev") && focused.isConnected, "focus returns to the live chevron");
});

test("D6: a missing MEMORY.md shows the saved snapshot, and an entry with no id/date/line has no empty meta row", async () => {
  const line = recallLine({ memoryUsed:[{ key:"k9", text:"Owner: hand edited rule with no ending at all" }] });
  const ui = loadRecallUi({ line, files:[{ path:"docs/workflow-architecture-v2.md" }], docsByPath:{} });
  ui.paint();
  const memIt = ui.document.querySelector(".rc-grp.mem .rc-it");
  assert.equal(memIt.querySelector(".rc-meta"), null, "no empty .rc-meta");

  await ui.ACT["rc-open-mem"](ui.document.querySelector("[data-act='rc-open-mem']"));
  const panel = ui.document.querySelector("#lpPanel");
  assert.match(panel.querySelector(".rc-rd-b").textContent, /changed or removed from MEMORY\.md/);
  assert.match(panel.querySelector(".rc-rd-b .rd-ln.is-hit").textContent, /hand edited rule/);
  assert.equal(panel.querySelector(".rc-rd-open"), null, "no Open in Docs for a missing MEMORY.md");
});

test("ProjectDocs.readsOf matches both OS-native and cross-slash full paths in Ran commands", t => {
  const dir = makeTmpDir("recall-reads-slash-");
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const known = new Set(["MEMORY.md", "docs/workflow-architecture-v2.md", "runbooks/deploy_cloud.md"]);
  const nativeFull = path.join(dir, "docs/workflow-architecture-v2.md");
  const forwardFull = path.join(dir, "runbooks/deploy_cloud.md").replace(/\\/g, "/");
  const backslashFull = path.join(dir, "docs/workflow-architecture-v2.md").replace(/\//g, "\\");
  const forwardRoot = path.resolve(dir).replace(/\\/g, "/");

  const foundNative = ProjectDocs.readsOf([
    { verb:"Ran", target:`cat "${nativeFull}"` },
    { verb:"Ran", target:`cat "${forwardFull}"` },
  ], dir, known);
  assert.ok(foundNative.includes("docs/workflow-architecture-v2.md"));
  assert.ok(foundNative.includes("runbooks/deploy_cloud.md"));

  const foundCrossSlash = ProjectDocs.readsOf([
    { verb:"Ran", target:`type "${backslashFull}"` },
    { verb:"Ran", target:`cd "${forwardRoot}" && sh .penecho/memory show` },
  ], dir, known);
  assert.ok(foundCrossSlash.includes("docs/workflow-architecture-v2.md"), "matches alternate path separator in full doc path");
  assert.ok(foundCrossSlash.includes("MEMORY.md"), "matches memory show when root uses forward slashes");
});

test("Composed multi-step workflow deduplicates memories and docs across steps and sorts removed docs last", () => {
  const line = {
    id:"PE-2203", slug:"wf-dedup", title:"Workflow dedup", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Build feature" },
      {
        id:"work-1", kind:"work", state:"done", agent:"antigravity", out:"Spec done.",
        memoryUsed:[
          { key:"k1", id:"PE-1911", date:"2026-12-10", line:12, text:"Owner: carries on from saved progress. (PE-1911, 2026-12-10)" },
        ],
        docReads:[
          { path:"docs/gone-spec.md", title:"Removed Spec" },
          { path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" },
        ],
      },
      {
        id:"work-2", kind:"work", state:"done", agent:"antigravity", out:"Build done.",
        memoryUsed:[
          { key:"k1", id:"PE-1911", date:"2026-12-10", line:12, text:"Owner: carries on from saved progress. (PE-1911, 2026-12-10)" },
          { key:"k2", id:"PE-1552", date:"2026-12-03", line:18, text:"Owner: top bar should never be covered. (PE-1552, 2026-12-03)" },
        ],
        docReads:[
          { path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" },
          { path:"docs/ipad-features.md", title:"PenEcho for iPad" },
        ],
      },
    ],
  };
  const ui = loadRecallUi({
    line,
    files:[
      { path:"MEMORY.md", mtime:1, size:100 },
      { path:"docs/workflow-architecture-v2.md", mtime:1, size:100 },
      { path:"docs/ipad-features.md", mtime:1, size:100 },
    ],
  });
  const items = ui.context.rcItemsForRun(ui.proj, line, { s:line.stations[2] }, [
    { run:{ s:line.stations[1] } },
    { run:{ s:line.stations[2] } },
  ]);
  assert.deepEqual(
    Array.from(items, i => ({ kind:i.kind, key:i.key, gone:Boolean(i.gone) })),
    [
      { kind:"mem", key:"mem:k1", gone:false },
      { kind:"mem", key:"mem:k2", gone:false },
      { kind:"doc", key:"doc:docs/workflow-architecture-v2.md", gone:false },
      { kind:"doc", key:"doc:docs/ipad-features.md", gone:false },
      { kind:"doc", key:"doc:docs/gone-spec.md", gone:true },
    ],
  );
});

// ---- Round 2 review regressions (C3, C4, C6, C8, C10) ----

test("C3: closeDetail and takeMeta merge citations by exact token so D10 does not drop D1", async t => {
  const root = makeTmpDir("recall-c3-");
  const stateDir = path.join(root, "state"), docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  const agents = { available:() => [{ id:"antigravity", available:true }], get:id => ({ id, available:true }) };
  const service = new Service({ directory:stateDir, agents, autoWatch:false });
  t.after(() => { try { service.close?.(); } catch {} fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"Demo", docsPath });
  const decisions = Array.from({ length:10 }, (_, i) => `Owner: standing rule number ${i + 1} for project consistency. (PE-${1900 + i + 1}, 2026-12-10)`);
  fs.writeFileSync(path.join(docsPath, "MEMORY.md"), makeMemoryMd(decisions));

  // Verify takeMeta accumulates D10 then D1 without substring collision.
  const { slug } = await service.createTopic(project, { text:"Q?", title:"Exact citation merge", kinds:["ask", "work"], agent:"antigravity", start:false });
  const run = { said:'First pass.\n<!-- penecho: used="D10" -->', agent:"antigravity" };
  service.takeMeta(project, slug, run);
  run.said = 'Second pass.\n<!-- penecho: used="D1" -->';
  service.takeMeta(project, slug, run);
  assert.equal(run.memoryUsed, "D10; D1", "takeMeta keeps D1 even when D10 is already recorded");

  // Also verify closeDetail merges existing used="D10" with final result used="D1".
  await service.closeDetail(project, slug, "work-1", {
    result:'Final answer.\n\n<!-- penecho: used="D1" -->',
    used:"D10",
    workdir:docsPath,
    who:"antigravity",
  });
  const rel = `lines/${slug}.md`;
  service.store.writeText(project, rel, service.store.readText(project, rel).text.replace("[ ]", "[x]"));
  const topic = service.store.scan(project).topics.find(x => x.slug === slug);
  const w1 = service.lineFrom(project, topic).stations.find(s => s.id === "work-1");
  assert.deepEqual((w1.memoryUsed || []).map(m => m.tag), ["D10", "D1"], "both D10 and D1 persist in memoryUsed");
});

test("C4: ProjectDocs.readsOf requires complete path boundaries and ignores .bak or prefix-colliding paths", t => {
  const dir = makeTmpDir("recall-c4-");
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const known = new Set(["MEMORY.md", "docs/guide.md"]);
  const root = path.resolve(dir);

  const falsePositives = ProjectDocs.readsOf([
    { verb:"Ran", target:`cat ${root}/docs/guide.md.bak` },
    { verb:"Ran", target:`cat "${root}/docs/guide.md.orig"` },
    { verb:"Ran", target:`cat /other${root}/docs/guide.md` },
    { verb:"Ran", target:`cd ${root}-other && cat docs/guide.md` },
  ], dir, known);
  assert.deepEqual(falsePositives, [], "backup/prefixed/sibling-dir paths must not attribute docs/guide.md");

  const valid = ProjectDocs.readsOf([
    { verb:"Ran", target:`cat "${root}/docs/guide.md"` },
  ], dir, known);
  assert.deepEqual(valid, ["docs/guide.md"], "exact full path with quote boundaries matches");
});

test("C4: ProjectDocs.readsOf resolves relative paths only against the active working directory or explicit cd", t => {
  const base = makeTmpDir("recall-c4-mixed-");
  t.after(() => fs.rmSync(base, { recursive:true, force:true }));
  const projDir = path.join(base, "project");
  const otherDir = path.join(base, "other");
  fs.mkdirSync(path.join(projDir, "docs"), { recursive:true });
  fs.mkdirSync(path.join(otherDir, "docs"), { recursive:true });
  const known = new Set(["MEMORY.md", "docs/guide.md", "docs/other.md"]);
  const projSlash = path.resolve(projDir).replace(/\\/g, "/");
  const otherSlash = path.resolve(otherDir).replace(/\\/g, "/");

  // Mixed absolute + relative command from /other must NOT attribute docs/other.md to /project.
  const mixed = ProjectDocs.readsOf([
    { verb:"Ran", target:`cat ${projSlash}/docs/guide.md docs/other.md` },
  ], projDir, known, { workdir:otherDir });
  assert.deepEqual(mixed, ["docs/guide.md"], "relative docs/other.md in /other must not be attributed to /project");

  // Explicit cd into /project then cd back to /other scopes relative attribution to /project only while inside it.
  const cdBackAndForth = ProjectDocs.readsOf([
    { verb:"Ran", target:`cd "${projSlash}" && cat docs/guide.md && cd "${otherSlash}" && cat docs/other.md` },
  ], projDir, known, { workdir:otherDir });
  assert.deepEqual(cdBackAndForth, ["docs/guide.md"], "cd into /project and then /other only attributes docs read while in /project");

  // Subshell cd does not leak outside parentheses.
  const subshell = ProjectDocs.readsOf([
    { verb:"Ran", target:`(cd "${projSlash}" && cat docs/guide.md) && cat docs/other.md` },
  ], projDir, known, { workdir:otherDir });
  assert.deepEqual(subshell, ["docs/guide.md"], "subshell cd does not leak into outer /other command");

  // Explicit cd out of /project when starting in /project prevents false attribution.
  const leaveProject = ProjectDocs.readsOf([
    { verb:"Ran", target:`cd "${otherSlash}" && cat docs/other.md` },
  ], projDir, known, { workdir:projDir });
  assert.deepEqual(leaveProject, [], "leaving /project via cd prevents attributing docs/other.md");

  // Explicit cd into a subdirectory of /project resolves files relative to that subdirectory.
  const subdir = ProjectDocs.readsOf([
    { verb:"Ran", target:`cd "${projSlash}/docs" && cat guide.md` },
  ], projDir, known, { workdir:otherDir });
  assert.deepEqual(subdir, ["docs/guide.md"], "cd into /project/docs resolves guide.md to docs/guide.md");

  // Explicit full-path memory show from /other still counts MEMORY.md without turning on relative docs attribution.
  const memShowAndOther = ProjectDocs.readsOf([
    { verb:"Ran", target:`sh '${projSlash}/.penecho/memory' show && cat docs/other.md` },
  ], projDir, known, { workdir:otherDir });
  assert.deepEqual(memShowAndOther, ["MEMORY.md"], "absolute .penecho/memory show records MEMORY.md without attributing relative docs/other.md");
});

test("C6: fitRecallRow falls back to an accessible icon-and-count badge when an unbroken phrase overflows a narrow row", () => {
  const longIdent = "super_long_unbroken_identifier_name_that_exceeds_309px_on_mobile_viewport_without_spaces";
  const line = recallLine({
    memoryUsed:[{ key:"k1", id:"PE-1911", date:"2026-12-10", line:7, text:`Owner: ${longIdent} (PE-1911, 2026-12-10)` }],
    docReads:[{ path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" }],
  });
  const ui = loadRecallUi({ line, files:[{ path:"docs/workflow-architecture-v2.md" }] });
  ui.paint();

  const rc = ui.document.querySelector(".rc");
  const row = rc.querySelector(".rc-row");
  Object.defineProperty(row, "clientWidth", { configurable:true, get:() => 309 });
  // Simulate narrow-mobile layout where any .rc-seg containing the unbroken identifier overflows 309px (e.g. 571px),
  // whereas an icon-and-count .rc-more badge alone fits easily (~90px).
  Object.defineProperty(row, "scrollWidth", {
    configurable:true,
    get() {
      const segs = this.querySelectorAll(".rc-seg");
      if (segs.length) return 571;
      const chev = this.querySelector(".rc-chev") ? 30 : 0;
      return 64 + chev;
    },
  });

  ui.context.fitRecallRow(rc);
  assert.equal(row.querySelectorAll(".rc-seg").length, 0, "oversized unbroken segment is replaced instead of pushing badge offscreen");
  const more = row.querySelector(".rc-more");
  assert.ok(more, "accessible icon-and-count badge is rendered");
  assert.match(more.querySelector(".m")?.textContent || "", /1/, "badge includes memory count");
  assert.match(more.querySelector(".d")?.textContent || "", /1/, "badge includes doc count");
  assert.ok(more.getAttribute("aria-label"), "badge carries an accessible aria-label");
  assert.ok(row.scrollWidth <= row.clientWidth, "final row fits within the narrow viewport");
});

test("C8: rcFindMemoryLineIndex refuses to highlight an unrelated memory rule sharing the same PE-ID and falls back to saved snapshot", async () => {
  const memMd = [
    "---",
    "project: PenEcho",
    "---",
    "## Decisions",
    "",
    "- Owner: completely unrelated rule that happens to share the same Line ID. (PE-1911, 2026-12-10)",
    "- Owner: another rule altogether. (PE-1552, 2026-12-03)",
  ].join("\n");
  const line = recallLine({
    memoryUsed:[{
      key:"k1", id:"PE-1911", date:"2026-12-10", line:6,
      text:"Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress. (PE-1911, 2026-12-10)",
    }],
  });
  const ui = loadRecallUi({
    line,
    files:[{ path:"MEMORY.md", mtime:1, size:200 }],
    docsByPath:{ "MEMORY.md":memMd },
  });
  ui.paint();

  assert.equal(
    ui.context.rcFindMemoryLineIndex(memMd.split("\n"), line.stations[1].memoryUsed[0]),
    -1,
    "unrelated rule sharing PE-1911 must not be returned",
  );

  await ui.ACT["rc-open-mem"](ui.document.querySelector("[data-act='rc-open-mem']"));
  const body = ui.document.querySelector("#lpPanel .rc-rd-b").textContent;
  assert.match(body, /changed or removed from MEMORY\.md/, "reader explains the cited rule is no longer matched");
  assert.match(body, /carries on from saved progress/, "reader displays the saved snapshot");
  assert.doesNotMatch(body, /completely unrelated rule/, "unrelated rule sharing the same PE-ID is never highlighted as the cited rule");
});

test("C8: rcFindMemoryLineIndex preserves identifier characters and case so API_KEY never matches APIKEY or api_key", async () => {
  const memMd = [
    "---",
    "project: PenEcho",
    "---",
    "## Decisions",
    "",
    "- Always use APIKEY (PE-1911, 2026-12-10)",
    "- Always use api_key (PE-1911, 2026-12-10)",
  ].join("\n");
  const entry = {
    key:"k1", id:"PE-1911", date:"2026-12-10", line:6,
    text:"Always use API_KEY (PE-1911, 2026-12-10)",
  };
  const line = recallLine({ memoryUsed:[entry] });
  const ui = loadRecallUi({
    line,
    files:[{ path:"MEMORY.md", mtime:1, size:200 }],
    docsByPath:{ "MEMORY.md":memMd },
  });
  ui.paint();

  assert.equal(
    ui.context.rcFindMemoryLineIndex(memMd.split("\n"), entry),
    -1,
    "API_KEY must not match APIKEY or api_key even with identical PE-ID and date",
  );

  await ui.ACT["rc-open-mem"](ui.document.querySelector("[data-act='rc-open-mem']"));
  const body = ui.document.querySelector("#lpPanel .rc-rd-b").textContent;
  assert.match(body, /changed or removed from MEMORY\.md/, "reader falls back to saved snapshot when identifier changed");
  assert.match(body, /Always use API_KEY/, "reader displays the saved API_KEY wording");
  assert.doesNotMatch(body, /Always use APIKEY/, "edited APIKEY line is never highlighted as the original rule");

  // Also verify exact identifier match still relocates when shifted to a new line.
  const shiftedMd = [
    "---",
    "project: PenEcho",
    "---",
    "## Decisions",
    "",
    "- Unrelated line inserted above (PE-2050, 2026-12-12)",
    "- Always use API_KEY (PE-1911, 2026-12-10)",
  ].join("\n");
  assert.equal(
    ui.context.rcFindMemoryLineIndex(shiftedMd.split("\n"), entry),
    6,
    "exact API_KEY rule still relocates cleanly from line 6 to line 7",
  );
});

test("C10: Escape restores keyboard focus to the initiating .rc-more or capsule control when .rc-chev is absent on narrow screens", () => {
  const line = recallLine({
    memoryUsed:[
      { key:"k1", id:"PE-1911", date:"2026-12-10", line:7, text:"Owner: carries on from saved progress. (PE-1911, 2026-12-10)" },
      { key:"k2", id:"PE-1552", date:"2026-12-03", line:8, text:"Owner: top bar should never be covered. (PE-1552, 2026-12-03)" },
    ],
    docReads:[
      { path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" },
      { path:"docs/ipad-features.md", title:"PenEcho for iPad" },
    ],
  });
  const ui = loadRecallUi({
    line,
    files:[
      { path:"docs/workflow-architecture-v2.md" },
      { path:"docs/ipad-features.md" },
    ],
  });
  ui.paint();

  // Simulate narrow layout contraction where chev:false removes .rc-chev, leaving one .rc-seg and .rc-more.
  const rc = ui.document.querySelector(".rc");
  const row = rc.querySelector(".rc-row");
  Object.defineProperty(row, "clientWidth", { configurable:true, get:() => 309 });
  Object.defineProperty(row, "scrollWidth", {
    configurable:true,
    get() {
      const segs = this.querySelectorAll(".rc-seg").length;
      const hasChev = Boolean(this.querySelector(".rc-chev"));
      if (segs > 1 || hasChev) return 420;
      return 260;
    },
  });
  ui.context.fitRecallRow(rc);
  assert.equal(rc.querySelector(".rc-chev"), null, "narrow layout omits .rc-chev");
  const moreBtn = rc.querySelector(".rc-more");
  assert.ok(moreBtn, "narrow layout exposes .rc-more");

  let focused = null;
  ui.window.HTMLElement.prototype.focus = function () { focused = this; };

  // Open via .rc-more, then press Escape -> focus returns to live .rc-more (never body).
  ui.ACT["rc-toggle"](moreBtn);
  assert.ok(ui.document.querySelector(".rc").classList.contains("is-open"));
  focused = null;
  assert.equal(ui.context.handleRecallEscape(), true);
  assert.ok(focused && focused.classList.contains("rc-more") && focused.isConnected, "Esc restores focus to the initiating .rc-more button");

  // Open via capsule .rc-seg, then press Escape -> focus returns to that .rc-seg (or visible fallback).
  const segBtn = ui.document.querySelector(".rc .rc-seg");
  ui.ACT["rc-seg"](segBtn);
  assert.ok(ui.document.querySelector(".rc").classList.contains("is-open"));
  focused = null;
  assert.equal(ui.context.handleRecallEscape(), true);
  assert.ok(focused && focused.classList.contains("rc-seg") && focused.isConnected, "Esc restores focus to the initiating .rc-seg capsule");
});

test("A recalled memory can be deleted from the recall sheet; project docs there have no delete", async () => {
  const memText = "Owner: when PenEcho switches models after a Work stops, the replacement carries on from saved progress. (PE-1911, 2026-12-10)";
  const otherText = "Owner: PenEcho CLI must never break the Codex desktop app (PE-1131, 2026-11-24)";
  const line = {
    id:"forget-test", slug:"forget-test", title:"Forget test", status:"done",
    stations:[
      { id:"ask-1", kind:"ask", state:"done", text:"Test delete" },
      {
        id:"work-1", kind:"work", state:"done", agent:"antigravity", out:"Answer text.",
        memoryUsed:[{ key:"k1", id:"PE-1911", date:"2026-12-10", line:7, text:memText }, { key:"k2", id:"PE-1131", date:"2026-11-24", line:9, text:otherText }],
        docReads:[{ path:"docs/workflow-architecture-v2.md", title:"PenEcho Workflow Architecture v2" }],
      },
    ],
  };
  const ui = loadRecallUi({ line, files:[{ path:"MEMORY.md", mtime:1, size:200 }, { path:"docs/workflow-architecture-v2.md", mtime:1, size:200 }] });
  const calls = [], toasts = [];
  ui.context.api = async (url, opts) => {
    calls.push({ url, body:opts?.body });
    if (opts?.body?.text === otherText) throw new Error(`No line contains "${otherText}".`);
    return { deleted:1 };
  };
  ui.context.toast = msg => toasts.push(msg);
  ui.S.docs["p1:MEMORY.md"] = { md:"old" };
  ui.context.docKey = (id, rel) => `${id}:${rel}`;
  ui.paint();
  const rcKey = "forget-test:work-1";
  ui.ACT["rc-toggle"](ui.document.querySelector(".rc-chev"));

  const sheet = () => ui.document.querySelector(".rc-sheet");
  assert.equal(sheet().querySelectorAll(".rc-grp.mem .rc-del").length, 2, "each recalled memory has a delete button");
  assert.equal(sheet().querySelector(".rc-grp.doc .rc-del"), null, "project docs are deleted only on the Docs page");
  assert.equal(sheet().querySelector(".rc-del").getAttribute("aria-label"), "Delete from memory");

  ui.ACT["rc-forget-mem"](sheet().querySelector('.rc-del[data-key="mem:k1"]'));
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ url:"/projects/p1/docs/forget", body:{ text:memText } }], "deletes the exact MEMORY.md line through the Docs page's route");
  assert.equal(ui.S.docs["p1:MEMORY.md"], undefined, "the cached MEMORY.md is dropped");
  const gone = sheet().querySelector('.rc-it[data-key="mem:k1"]');
  assert.ok(gone.classList.contains("is-gone"), "deleted memory shows as removed");
  assert.match(gone.textContent, /Removed/);
  assert.equal(gone.querySelector(".rc-del"), null, "a removed memory has no delete button");
  assert.ok(ui.document.querySelector(`.rc[data-rc-key="${rcKey}"] .rc-seg.mem.is-gone`), "the capsule shows it as removed too");
  assert.deepEqual(toasts, ["Deleted from memory"]);

  // A line already deleted elsewhere since the Run is shown as removed instead of failing.
  ui.ACT["rc-forget-mem"](sheet().querySelector('.rc-del[data-key="mem:k2"]'));
  await new Promise(r => setTimeout(r, 0));
  assert.ok(sheet().querySelector('.rc-it[data-key="mem:k2"]').classList.contains("is-gone"));
  assert.equal(calls.length, 2);
});

test("write-only Run shows confirmed changes without counting a read or repeating a save", t => {
  const docs = makeTmpDir("memory-save-");
  t.after(() => fs.rmSync(docs, { recursive:true, force:true }));
  const file = path.join(docs, "MEMORY.md");
  const old = "Use short titles. (2026-12-01)", updated = "Use clear titles. (2026-12-14)", added = "Keep tests isolated. (2026-12-14)";
  fs.writeFileSync(file, makeMemoryMd([old]));
  const ops = path.join(docs, "ops.json");
  fs.writeFileSync(ops, JSON.stringify([{ op:"replace", old:"D1", text:updated }, { op:"add", section:"Facts", text:added }]));
  let output;
  assert.equal(Memory.main(["apply", ops], { file, out:s => { output = s; } }), 0);
  const row = { verb:"Ran", target:"sh .penecho/memory apply ops.json", state:"done", output };
  const record = rows => ProjectDocs.recordWork(docs, { work:"demo/work-1", rows, workdir:docs });
  const result = record([row, row]);
  assert.deepEqual(result.memorySaved.map(m => [m.action, m.text]), [["updated", updated], ["added", added]]);
  assert.deepEqual(result.read, []);
  assert.deepEqual(result.memoryUsed, []);
  for (const change of [{ state:"failed" }, { target:"sh ../other/.penecho/memory apply" }, { target:"cat output" }, { truncated:true }, { output:"Nothing changed." }, { output:"Deleted: " + old }]) {
    assert.deepEqual(record([{ ...row, ...change }]).memorySaved, []);
  }
  const line = recallLine({ memorySaved:result.memorySaved, docReads:[] });
  const ui = loadRecallUi({ line });
  ui.paint();
  assert.equal(ui.document.querySelector(".rc-row .lead").textContent, "Updated");
  assert.match(ui.document.querySelector(".rc-row").textContent, /Remembered/);
  ui.ACT["rc-seg"](ui.document.querySelector(".rc-seg"));
  const sheet = ui.document.querySelector(".rc-sheet");
  assert.match(sheet.textContent, /Remembered.*Keep tests isolated/);
  assert.match(sheet.textContent, /Updated in memory.*Use clear titles/);
  assert.match(sheet.textContent, /Recalled memories/);
  ui.setZh(true);
  ui.paint();
  assert.match(ui.document.querySelector(".rc-sheet").textContent, /新增记忆.*更新的记忆/);
});
