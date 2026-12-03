"use strict";
require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const sharp = require("sharp");
const { parseHTML } = require("./helpers/dom.js");

const ROOT = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const between = (source, from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return source.slice(start, end);
};

const {
  newBundle,
  makePicture,
  canvasLayout,
  savedViewOf,
  textBoxBoundsOf,
  linesFor,
} = require("../src/server/project-lines/canvas-file.js");
const { Service } = require("../src/server/project-lines/service.js");

async function inkTilePng(left, top, width, height) {
  return sharp({
    create:{ width:512, height:512, channels:4, background:{ r:0, g:0, b:0, alpha:0 } },
  }).composite([{
    input:await sharp({
      create:{ width, height, channels:4, background:{ r:25, g:35, b:55, alpha:1 } },
    }).png().toBuffer(),
    left,
    top,
  }]).png().toBuffer();
}

function makeDiagram(title = "Simple Web App Architecture") {
  return JSON.stringify({
    type:"architecture",
    version:1,
    title,
    nodes:[
      { id:"client", label:"Browser", type:"frontend", group:"edge" },
      { id:"api", label:"API Server", type:"backend", group:"core" },
      { id:"db", label:"Postgres", type:"database", group:"core" },
    ],
    groups:[
      { id:"edge", label:"Client" },
      { id:"core", label:"Backend" },
    ],
    edges:[
      { from:"client", to:"api", label:"HTTPS" },
      { from:"api", to:"db", label:"SQL" },
    ],
  });
}

test("canvasLayout computes trimmed ink bounds, textBox bounds, viewport, and non-overlapping blank regions", async () => {
  const bundle = newBundle({ id:"canvas-1", name:"Web Sketch" });
  const tile = await inkTilePng(40, 80, 220, 140);
  // Tile (20, 20) sits at x=10240..10752, y=10240..10752; actual ink is at x=10280..10500, y=10320..10460.
  bundle.assets.push({
    kind:"tile",
    mimeType:"image/png",
    dataBase64:tile.toString("base64"),
    metadata:{ tileKey:"20,20" },
  });
  bundle.manifest.textBoxes.push({
    id:"tb-1",
    x:10260,
    y:10520,
    text:"Draw a simple web app architecture",
    fontSize:28,
  });
  const liveView = { x:10000, y:10000, w:2600, h:1500 };
  linesFor(bundle).viewBox = liveView;

  assert.deepEqual(savedViewOf(bundle), liveView);
  const tbBox = textBoxBoundsOf(bundle.manifest.textBoxes[0]);
  assert.ok(tbBox && tbBox.w > 100 && tbBox.h > 24);

  const layout = await canvasLayout(bundle, liveView);
  assert.deepEqual(layout.viewport, liveView);
  assert.ok(layout.ink, "trimmed ink box detected");
  assert.equal(layout.ink.x, 10280);
  assert.equal(layout.ink.y, 10320);
  assert.equal(layout.ink.w, 220);
  assert.equal(layout.ink.h, 140);
  assert.ok(layout.occupied.some(o => o.kind === "ink"));
  assert.ok(layout.occupied.some(o => o.kind === "text" && o.text.includes("web app architecture")));
  assert.ok(layout.blankSpots.length >= 1, "at least one blank region suggested");
  const rightSpot = layout.blankSpots.find(s => s.insideViewport);
  assert.ok(rightSpot, "suggests an in-viewport blank region when right side is open");
  assert.ok(rightSpot.x >= layout.ink.x + layout.ink.w, "blank spot avoids existing ink");
  assert.ok(rightSpot.y > liveView.y, "blank spot respects top chrome safe inset");
});

test("makePicture places a diagram inside the safe viewport without overlapping ink or clipping top edge", async () => {
  const bundle = newBundle({ id:"canvas-2", name:"Web Sketch" });
  const tile = await inkTilePng(30, 50, 240, 180);
  bundle.assets.push({
    kind:"tile",
    mimeType:"image/png",
    dataBase64:tile.toString("base64"),
    metadata:{ tileKey:"20,20" },
  });
  const liveView = { x:10000, y:10000, w:2600, h:1500 };
  linesFor(bundle).viewBox = liveView;

  // Automatic placement (omits explicit x/y) should pick the open area inside the safe viewport.
  const autoMade = await makePicture({
    source:"files/web/canvas+arch.diagram.json",
    text:makeDiagram(),
    existing:JSON.stringify(bundle),
    name:"arch",
    placement:{ view:liveView },
  });
  const autoWidget = JSON.parse(Buffer.from(autoMade.bundle.assets.find(a => a.kind === "widget").dataBase64, "base64").toString("utf8"));
  assert.ok(autoWidget.x >= 10270 + 240, `expected widget to clear ink right edge, got x=${autoWidget.x}`);
  assert.ok(autoWidget.y >= liveView.y + 80, `expected widget below top safe inset, got y=${autoWidget.y}`);
  assert.ok(autoWidget.y + autoWidget.h <= liveView.y + liveView.h, "widget fits vertically inside viewport");
  assert.ok(autoMade.bundle.assets.some(a => a.kind === "tile"), "existing ink tile preserved");

  // Explicit placement (x, y, w) should be honored directly.
  const explicitMade = await makePicture({
    source:"files/web/canvas+custom.diagram.json",
    text:makeDiagram("Explicit Architecture"),
    existing:JSON.stringify(autoMade.bundle),
    name:"custom",
    placement:{ spot:{ x:11200, y:10400 }, width:1100, view:liveView },
  });
  const widgets = explicitMade.bundle.assets
    .filter(a => a.kind === "widget")
    .map(a => JSON.parse(Buffer.from(a.dataBase64, "base64").toString("utf8")));
  assert.equal(widgets.length, 2, "both widgets preserved");
  const custom = widgets.find(w => w.title === "Explicit Architecture");
  assert.ok(custom);
  assert.equal(custom.x, 11200);
  assert.equal(custom.y, 10400);
  assert.equal(custom.w, 1100);
});

test("Service.canvasInfo supports haveSha unchanged fast path and writeCanvas returns fresh sha", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-sha-"));
  const docs = path.join(dir, "docs");
  fs.mkdirSync(docs, { recursive:true });
  const service = new Service({
    directory:path.join(dir, "data"),
    agents:{ available:() => [], list:() => [] },
    autoWatch:false,
    carryOn:false,
    recoverOnStart:false,
    keepAgents:false,
    router:null,
    folderWatch:{ enabled:false },
  });
  try {
    const project = service.store.create({ name:"Sha Test", docsPath:docs });
    const bundle = newBundle({ id:"canvas-sha", name:"Fast Canvas" });
    const written = await service.writeCanvas(project, "files/fast/canvas.penecho.json", {
      title:"Fast Canvas",
      source:bundle,
      view:{ x:100, y:200, w:1400, h:900 },
    });
    assert.match(written.sha, /^[a-f0-9]{64}$/);
    assert.deepEqual(service.openCanvas(project, "files/fast/canvas.penecho.json")?.box, { x:100, y:200, w:1400, h:900 });

    const hit = service.canvasInfo(project, "files/fast/canvas.penecho.json", { haveSha:written.sha });
    assert.equal(hit.exists, true);
    assert.equal(hit.unchanged, true);
    assert.equal(hit.sha, written.sha);
    assert.equal(hit.source, undefined);

    const miss = service.canvasInfo(project, "files/fast/canvas.penecho.json", { haveSha:"deadbeef" });
    assert.equal(miss.exists, true);
    assert.equal(miss.unchanged, undefined);
    assert.equal(miss.sha, written.sha);
    assert.ok(miss.source && typeof miss.source === "object");
  } finally {
    try { service.close?.(); } catch {}
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test("canvas-shell enables warm one-page switching for editable HOSTED projects and stays off for read-only shares", async () => {
  function bootHostedShell({ readOnly = false } = {}) {
    const { document, window } = parseHTML('<!doctype html><html><head></head><body><div id="app"><aside id="rail"></aside><section id="canvasStage" hidden></section></div></body></html>');
    const posted = [], rekeyed = [], addressed = [], went = [];
    const loc = { href:"https://penecho.ai/canvas/projects.html?hosted=my-canvases#my-canvases/canvases", origin:"https://penecho.ai", hash:"#my-canvases/canvases" };
    const create = document.createElement.bind(document);
    document.createElement = tag => { const el = create(tag); if (tag === "iframe") el.contentWindow = { postMessage:msg => posted.push(msg) }; return el; };
    const S = { cur:"my-canvases", route:{ view:"canvases" }, projects:[{ id:"my-canvases" }, { id:"proj-b" }], data:{ "my-canvases":{}, "proj-b":{} } };
    const HOSTED = { key:"my-canvases", read:readOnly, shared:readOnly };
    const ctx = vm.createContext({
      window, document, location:loc, URL, URLSearchParams, S, EMBED:null, HOSTED, lineProjectsHidden:false,
      history:{ pushState:(_s, _t, url) => { loc.hash = url; }, replaceState:(_s, _t, url) => { loc.hash = url; }, back() {} },
      addEventListener() {},
      setTimeout:(fn, ms) => { if (ms === 1200) { fn(); return 0; } const t = setTimeout(fn, ms); t.unref?.(); return t; }, clearTimeout,
      navigator:{}, matchMedia:() => ({ matches:false }),
      summaryOf:id => S.projects.find(p => p.id === id), project:() => null, routeToHash:() => "my-canvases/canvases",
      renderRail() {}, render() {}, toast() {}, loadState:async () => false, refreshAfterChange() {},
      hostedRekey:id => { rekeyed.push(id); HOSTED.key = id; },
      hostedAddress:() => addressed.push(loc.hash),
      hostedGo:dest => went.push(dest),
      hostedHash:(rest, proj) => `${proj}/${String(rest || "").replace(/^#/, "")}`,
    });
    window.top = {}; // Hosted runs inside dashboard iframe!
    window.requestIdleCallback = fn => fn();
    vm.runInContext(read("public/lines/canvas-shell.js"), ctx);
    return { shell:window.PenEchoCanvasShell, document, loc, posted, rekeyed, addressed, went };
  }

  const readOnly = bootHostedShell({ readOnly:true });
  assert.equal(readOnly.shell.enabled(), false, "read-only shared projects keep existing read-only flow");

  const hosted = bootHostedShell({ readOnly:false });
  assert.equal(hosted.shell.enabled(), true, "editable hosted projects enable persistent Canvas shell even inside dashboard iframe");
  hosted.shell.warmSoon();
  const frame = hosted.document.getElementById("canvasFrame");
  assert.ok(frame, "warm Canvas frame created");
  assert.match(frame.getAttribute("src"), /^\/canvas\/project\?shell=1&warm=1/);

  await hosted.shell.open({ project:"proj-b", source:"files/arch/canvas.penecho.json", title:"Arch" });
  assert.deepEqual(hosted.rekeyed, ["proj-b"], "switches hosted project key cleanly");
  assert.ok(hosted.addressed.at(-1).includes("proj-b/canvas/"), "updates dashboard address bar");
});

test("projectLinesOpen reuses bounded SHA-validated cache on unchanged response and projectLinesTake auto-focuses off-screen AI widgets", async () => {
  const bridge = read("src/client/app/project-lines-bridge.js");
  const storage = new Map();
  const requests = [];
  let decodedCalls = 0, renderedCalls = 0, rememberedView = 0;
  const records = new Map();
  let active = "blank";

  const state = {
    theme:"light",
    language:"en",
    scale:0.6,
    panX:-5800,
    panY:-5800,
    drawing:false,
    navigationLocked:false,
    widgetGesture:null,
    widgetEdit:null,
    pendingWidget:null,
    widgets:[],
    nextWidgetId:1,
    currentSnapshotManifestExtensions:{},
  };
  const ctx = vm.createContext({
    URL, URLSearchParams, AbortController, encodeURIComponent, console, Math, Number, Array, Object, Map, Set, JSON, Date,
    localStorage:{
      getItem:k => storage.has(k) ? storage.get(k) : null,
      setItem:(k, v) => storage.set(k, String(v)),
      removeItem:k => storage.delete(k),
    },
    location:{ origin:"https://penecho.ai", href:"https://penecho.ai/canvas/project?shell=1", search:"?shell=1" },
    window:{ parent:{} },
    matchMedia:() => ({ matches:true }), // prefers-reduced-motion => synchronous camera focus in test
    performance:{ now:() => 1000, mark() {} },
    document:{ querySelector:() => null },
    state,
    SIZE:20000,
    projectLinesInShell:true,
    projectLinesHost:{ account:"acct-1", fetch:(...a) => ctx.fetch(...a), address:p => p },
    projectLinesZh:() => false,
    projectLinesFetch:(...a) => ctx.fetch(...a),
    projectLinesRememberDoc() {},
    projectLinesWasUnsaved:() => false,
    projectLinesUnsavedBase:() => null,
    projectLinesRestoreView() {},
    projectLinesRememberView:() => { rememberedView++; },
    setStatus() {},
    setCanvasMode() {},
    requestRender:() => { renderedCalls++; },
    updateCoordinates() {},
    canvasFitViewportSize:() => ({ width:1000, height:800 }),
    canvasDocuments:{ records, get activeId() { return active; } },
    canvasDocumentsDraft:{},
    canvasDocumentsDraftKey:() => "draft-1",
    canvasDocumentsStartDraft:async () => {},
    canvasDocumentsSettleDraft:async () => {},
    canvasDocumentsRender() {},
    canvasDocumentsScheduleDraft() {},
    canvasDocumentsIsActive:d => d.id === active,
    canvasDocumentsClose:async id => { records.delete(id); active = "blank"; },
    canvasDocumentsRecord:(meta, stored) => ({ id:meta.documentId, stored }),
    canvasDocumentsPersist:async () => {},
    canvasDocumentsShow:async id => { active = id; },
    canvasAgentHash:async s => s.replace(/[^a-z0-9]/gi, "_"),
    readSnapshotBundle:async src => { decodedCalls++; return { item:{ id:`snap-${src.ver}`, name:"Demo", createdAt:1 }, tileEntries:[{ k:"0,0" }] }; },
    snapshotExtensionObject:x => ({ ...(x || {}) }),
    enableSnapshotWidgetPlugins:async () => {},
    widgetRecord:w => ({ ...w, pluginId:"architecture" }),
    pluginEnabled:() => true,
    mountWidget() {},
    unmountWidget() {},
    fetch:async url => {
      requests.push(url);
      const q = new URL(url, "https://penecho.ai").searchParams;
      const haveSha = q.get("haveSha");
      if (haveSha === "sha-v1") {
        return { ok:true, json:async () => ({ exists:true, unchanged:true, sha:"sha-v1", base:"rev-1", context:"" }) };
      }
      return { ok:true, json:async () => ({ exists:true, sha:"sha-v1", base:"rev-1", source:{ ver:1 }, context:"" }) };
    },
  });

  vm.runInContext(
    'let projectLinesTarget = { project:"my-canvases", source:"files/demo/canvas.penecho.json", doc:"", title:"Demo", draft:false, fresh:false };\n' +
    'const PROJECT_LINES_GAVE_WAY = Symbol("gave way");\n' +
    between(bridge, "  const projectLinesNewRun =", "  const projectLinesUnsavedKey") +
    between(bridge, "  async function projectLinesRequest(", "  // A picture from a project") +
    between(bridge, "  async function projectLinesOpen(", "  // The picture a new Canvas") +
    between(bridge, "  const PROJECT_LINES_PULL_MS =", "  // The part of the Canvas the person sees:") +
    "\nglobalThis.openNow = projectLinesOpen; globalThis.takeNow = projectLinesTake; globalThis.focusNow = projectLinesFocusWidgets; globalThis.memCache = projectLinesSnapshotCache;",
    ctx
  );

  // 1. Cold open downloads and decodes once, and caches by SHA.
  await ctx.openNow();
  assert.equal(decodedCalls, 1);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0], /haveSha=/);

  // 2. Re-open sends haveSha=sha-v1, gets unchanged:true, skips readSnapshotBundle completely!
  await ctx.openNow();
  assert.equal(decodedCalls, 1, "unchanged SHA reuses cached decoded snapshot without re-decoding");
  assert.equal(requests.length, 2);
  assert.match(requests[1], /haveSha=sha-v1/);

  // 3. If memory cache is cleared while localStorage still holds the SHA pointer, transparently falls back to full fetch!
  ctx.memCache.clear();
  await ctx.openNow();
  assert.equal(decodedCalls, 2, "evicted cache falls back transparently to full fetch");
  assert.equal(requests.length, 4, "sent haveSha first, then transparently retried full fetch");
  assert.doesNotMatch(requests[3], /haveSha=/);

  // 4. AI places a new diagram clipped above the top toolbar -> auto-focus pans it cleanly into clear viewport.
  const taken = await ctx.takeNow({
    sources:{ "widget-1":"hash-1" },
    widgets:[{ id:"widget-1", x:10200, y:9200, w:1200, h:760, title:"Web App Architecture" }],
  });
  assert.equal(taken, 1);
  assert.ok(rememberedView >= 1, "camera position persisted after auto-focus");
  const screenTop = state.panY + 9200 * state.scale;
  const screenBottom = screenTop + 760 * state.scale;
  const screenLeft = state.panX + 10200 * state.scale;
  const screenRight = screenLeft + 1200 * state.scale;
  assert.ok(screenTop >= 68, `widget top (${screenTop}) clears top chrome`);
  assert.ok(screenBottom <= 800 - 72, `widget bottom (${screenBottom}) clears bottom dock`);
  assert.ok(screenLeft >= 0 && screenRight <= 1000, `widget fits horizontally (${screenLeft}..${screenRight})`);

  // 5. Already comfortably visible widget does NOT jolt the camera.
  const prevPanX = state.panX, prevPanY = state.panY, prevScale = state.scale;
  assert.equal(ctx.focusNow({ x:10200, y:9200, w:1200, h:760 }, { onlyIfOffscreen:true }), false);
  assert.deepEqual([state.panX, state.panY, state.scale], [prevPanX, prevPanY, prevScale]);

  // 6. Never hijacks camera while drawing or navigation-locked.
  state.drawing = true;
  assert.equal(ctx.focusNow({ x:2000, y:2000, w:1000, h:600 }, { onlyIfOffscreen:true }), false);
  state.drawing = false;
  state.navigationLocked = true;
  assert.equal(ctx.focusNow({ x:2000, y:2000, w:1000, h:600 }, { onlyIfOffscreen:true }), false);
  assert.ok(renderedCalls >= 1);
});
