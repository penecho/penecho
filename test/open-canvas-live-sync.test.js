"use strict";
require("./helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const sharp = require("sharp");

const { Service } = require("../src/server/project-lines/service.js");
const { newBundle, linesFor, bundleInfo, bundleSigs, makePicture } = require("../src/server/project-lines/canvas-file.js");

const ROOT = path.resolve(__dirname, "..");

function makeTempDir(t, prefix = "open-canvas-sync-") {
  const base = path.join(ROOT, ".tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}

function makeService(root) {
  const docs = path.join(root, "docs");
  fs.mkdirSync(docs, { recursive:true });
  const service = new Service({
    directory:path.join(root, "state"),
    agents:{ available:() => [], list:() => [] },
    autoWatch:false,
    carryOn:false,
    recoverOnStart:false,
    keepAgents:false,
    router:null,
    folderWatch:{ enabled:false },
  });
  const project = service.store.create({ name:"Open Canvas Sync", docsPath:docs });
  return { service, project, docs };
}

async function inkTilePng(color = "#2563eb") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect x="40" y="60" width="220" height="120" rx="14" stroke="${color}" stroke-width="6" fill="none"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function sliceBetween(text, start, end) {
  const i = text.indexOf(start);
  assert.ok(i >= 0, `missing start marker: ${start}`);
  const j = text.indexOf(end, i + start.length);
  assert.ok(j > i, `missing end marker: ${end}`);
  return text.slice(i, j);
}

test("server pullCanvas detects native ink/text/image/object edits via cached metadata with zero extra reads on unchanged polls", async t => {
  const root = makeTempDir(t);
  const { service, project, docs } = makeService(root);
  t.after(() => service.close());

  const rel = "files/canvas-2/canvas.penecho.json";
  const full = path.join(docs, rel);
  const blank = newBundle({ id:"lines-c2", name:"Canvas 2" });
  const written = await service.writeCanvas(project, rel, { title:"Canvas 2", source:blank });
  assert.match(written.sha, /^[a-f0-9]{64}$/);
  assert.match(written.contentSig, /^[a-f0-9]{16}$/);
  assert.match(written.widgetsSig, /^[a-f0-9]{16}$/);

  // 1. Prime canvasMetas, then verify unchanged polls do ZERO file reads and return no reload.
  const firstPoll = await service.pullCanvas(project, {
    path:rel,
    sources:{},
    sha:written.sha,
    base:written.base,
    contentSig:written.contentSig,
    widgetsSig:written.widgetsSig,
  });
  assert.equal(firstPoll.reload, undefined);
  assert.deepEqual(firstPoll.widgets, []);
  assert.equal(firstPoll.sha, written.sha);

  let readCalls = 0;
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = function patched(target, ...rest) {
    if (String(target) === full) readCalls++;
    return origReadFileSync.call(this, target, ...rest);
  };
  try {
    const idlePoll = await service.pullCanvas(project, {
      path:rel,
      sources:{},
      sha:written.sha,
      base:written.base,
      contentSig:written.contentSig,
      widgetsSig:written.widgetsSig,
    });
    assert.equal(idlePoll.reload, undefined);
    assert.equal(idlePoll.sha, written.sha);
    assert.equal(readCalls, 0, "unchanged poll hits canvasMetas cache with zero file reads");

    // canvasInfo with matching haveSha also hits cached meta without reading the full file!
    const fastInfo = service.canvasInfo(project, rel, { haveSha:written.sha });
    assert.equal(fastInfo.unchanged, true);
    assert.equal(fastInfo.sha, written.sha);
    assert.equal(fastInfo.contentSig, written.contentSig);
    assert.equal(fastInfo.widgetsSig, written.widgetsSig);
    assert.equal(readCalls, 0, "canvasInfo haveSha hit skips full-file read");
  } finally {
    fs.readFileSync = origReadFileSync;
  }

  // 2. Agent draws native raster ink (draw_primitives) without touching sources or rev.
  const tilePng = await inkTilePng();
  const afterInk = JSON.parse(fs.readFileSync(full, "utf8"));
  afterInk.assets.push(
    { kind:"tile", contentType:"image/png", metadata:{ tileKey:"1,0" }, dataBase64:tilePng.toString("base64") },
    { kind:"tile", contentType:"image/png", metadata:{ tileKey:"1,1" }, dataBase64:tilePng.toString("base64") },
  );
  fs.writeFileSync(full, JSON.stringify(afterInk));

  const inkPoll = await service.pullCanvas(project, {
    path:rel,
    sources:{},
    sha:written.sha,
    base:written.base,
    contentSig:written.contentSig,
    widgetsSig:written.widgetsSig,
  });
  assert.equal(inkPoll.reload, true, "native raster ink update signals reload:true");
  assert.equal(inkPoll.source, undefined, "pullCanvas stays small and never inlines the full bundle");
  assert.notEqual(inkPoll.sha, written.sha);
  assert.notEqual(inkPoll.contentSig, written.contentSig);

  // Legacy client (omitting sha) keeps exact legacy behavior.
  const legacyPoll = await service.pullCanvas(project, { path:rel, sources:{} });
  assert.equal(legacyPoll.reload, undefined);
  assert.deepEqual(legacyPoll.widgets, []);

  // 3. Agent adds native textBox (create_text).
  const afterText = JSON.parse(fs.readFileSync(full, "utf8"));
  afterText.manifest.textBoxes.push({ id:"tb-1", x:600, y:120, w:240, h:48, text:"Start -> Process -> Done", fontSize:22, color:"#1f2937" });
  fs.writeFileSync(full, JSON.stringify(afterText));

  const textPoll = await service.pullCanvas(project, {
    path:rel,
    sources:{},
    sha:inkPoll.sha,
    base:written.base,
    contentSig:inkPoll.contentSig,
    widgetsSig:inkPoll.widgetsSig,
  });
  assert.equal(textPoll.reload, true, "native textBox update signals reload:true");

  // 4. Widget-only update (via makePicture / sources) uses fast incremental widgets path (NO full reload).
  const diagramText = JSON.stringify({
    type:"workflow",
    title:"3-Step Flow",
    nodes:[{ id:"a", label:"Start", type:"start" }, { id:"b", label:"Done", type:"end" }],
    edges:[{ from:"a", to:"b" }],
  });
  const madeWidget = await makePicture({
    source:"files/canvas-2/canvas+flow.diagram.json",
    text:diagramText,
    existing:fs.readFileSync(full, "utf8"),
    name:"flow",
  });
  fs.writeFileSync(full, JSON.stringify(madeWidget.bundle));

  const widgetPoll = await service.pullCanvas(project, {
    path:rel,
    sources:{},
    sha:textPoll.sha,
    base:written.base,
    contentSig:textPoll.contentSig,
    widgetsSig:textPoll.widgetsSig,
  });
  assert.equal(widgetPoll.reload, undefined, "widget-only update stays on fast incremental widgets path");
  assert.equal(widgetPoll.widgets.length, 1);
  assert.ok(Object.keys(widgetPoll.sources).length === 1);

  // 5. edit_canvas_object moves a managed widget (without touching sources) -> triggers reload:true!
  const movedBundle = JSON.parse(fs.readFileSync(full, "utf8"));
  const wAsset = movedBundle.assets.find(a => a.kind === "widget");
  const wObj = JSON.parse(Buffer.from(wAsset.dataBase64, "base64").toString("utf8"));
  wObj.x += 300;
  wAsset.dataBase64 = Buffer.from(JSON.stringify(wObj)).toString("base64");
  fs.writeFileSync(full, JSON.stringify(movedBundle));

  const movedPoll = await service.pullCanvas(project, {
    path:rel,
    sources:widgetPoll.sources,
    sha:widgetPoll.sha,
    base:written.base,
    contentSig:widgetPoll.contentSig,
    widgetsSig:widgetPoll.widgetsSig,
  });
  assert.equal(movedPoll.reload, true, "managed widget move/resize outside sources triggers reload:true");

  // 6. renameCanvas ONLY does NOT trigger a full bundle reload.
  await service.renameCanvas(project, { path:rel, title:"Flowchart Renamed" });
  const renamePoll = await service.pullCanvas(project, {
    path:rel,
    sources:movedPoll.sources,
    name:"Canvas 2",
    sha:movedPoll.sha,
    base:written.base,
    contentSig:movedPoll.contentSig,
    widgetsSig:movedPoll.widgetsSig,
  });
  assert.equal(renamePoll.reload, undefined, "rename-only does not trigger full bundle reload");
  assert.equal(renamePoll.name, "Flowchart Renamed");

  // 7. redrawPicture clearing lines.behind returns fresh sha and never triggers a spurious reload,
  // while a stale redrawPicture BEFORE reload refuses to clobber the overview PNG or clear behind.
  const behindBundle = JSON.parse(fs.readFileSync(full, "utf8"));
  linesFor(behindBundle).behind = true;
  fs.writeFileSync(full, JSON.stringify(behindBundle));
  const beforeRedrawSig = service.canvasSigOf(project, rel);
  const staleRedraw = service.redrawPicture(project, rel, {
    png:`data:image/png;base64,${tilePng.toString("base64")}`,
    base:written.base,
    sources:movedPoll.sources,
    sha:written.sha,
    contentSig:written.contentSig,
    widgetsSig:written.widgetsSig,
  });
  assert.equal(staleRedraw.taken, false, "stale redrawPicture before reload refuses to overwrite overview PNG");
  assert.equal(staleRedraw.reload, true, "stale redrawPicture signals reload:true");
  const legacyStaleRedraw = service.redrawPicture(project, rel, {
    png:`data:image/png;base64,${tilePng.toString("base64")}`,
    base:written.base,
    sources:movedPoll.sources,
  });
  assert.equal(legacyStaleRedraw.taken, false, "legacy redrawPicture without sha also refuses when disk has same-rev agent edits");
  assert.equal(legacyStaleRedraw.reload, true);
  const redrawn = service.redrawPicture(project, rel, {
    png:`data:image/png;base64,${tilePng.toString("base64")}`,
    base:written.base,
    sources:movedPoll.sources,
    sha:beforeRedrawSig.sha,
    contentSig:beforeRedrawSig.contentSig,
    widgetsSig:beforeRedrawSig.widgetsSig,
  });
  assert.equal(redrawn.taken, true);
  assert.match(redrawn.sha, /^[a-f0-9]{64}$/);
  const afterRedrawPoll = await service.pullCanvas(project, {
    path:rel,
    sources:movedPoll.sources,
    sha:beforeRedrawSig.sha,
    base:written.base,
    contentSig:beforeRedrawSig.contentSig,
    widgetsSig:beforeRedrawSig.widgetsSig,
  });
  assert.equal(afterRedrawPoll.reload, undefined, "clearing lines.behind never causes a spurious reload");

  // 8. Another browser tab saving (bumping rev) does NOT trigger agent reload.
  const tab2 = JSON.parse(fs.readFileSync(full, "utf8"));
  tab2.manifest.textBoxes.push({ id:"tb-tab2", x:1200, y:500, w:180, h:40, text:"From tab 2", fontSize:18, color:"#111111" });
  await service.writeCanvas(project, rel, {
    title:"Flowchart Renamed",
    source:tab2,
    base:written.base,
    sha:redrawn.sha,
    contentSig:beforeRedrawSig.contentSig,
    widgetsSig:beforeRedrawSig.widgetsSig,
  });
  const multiTabPoll = await service.pullCanvas(project, {
    path:rel,
    sources:movedPoll.sources,
    sha:redrawn.sha,
    base:written.base, // stale base from Tab 1
    contentSig:beforeRedrawSig.contentSig,
    widgetsSig:beforeRedrawSig.widgetsSig,
  });
  assert.equal(multiTabPoll.reload, undefined, "another browser tab's save keeps multi-tab conflict protection");

  // 9. Brand-new blank canvas (client sha="") where agent creates the file with raster ink -> reload:true.
  const freshRel = "files/canvas-3/canvas.penecho.json";
  const freshFull = path.join(docs, freshRel);
  fs.mkdirSync(path.dirname(freshFull), { recursive:true });
  const freshBundle = newBundle({ id:"lines-c3", name:"Canvas 3" });
  freshBundle.assets.push({ kind:"tile", contentType:"image/png", metadata:{ tileKey:"1,0" }, dataBase64:tilePng.toString("base64") });
  fs.writeFileSync(freshFull, JSON.stringify(freshBundle));
  const freshPoll = await service.pullCanvas(project, { path:freshRel, sources:{}, sha:"", base:"" });
  assert.equal(freshPoll.reload, true, "agent creating a brand-new canvas with ink triggers reload:true");
});

test("server writeCanvas refuses to overwrite same-revision agent ink before reload (both modern and direct/legacy callers)", async t => {
  const root = makeTempDir(t, "open-canvas-save-guard-");
  const { service, project, docs } = makeService(root);
  t.after(() => service.close());

  const rel = "files/canvas-guard/canvas.penecho.json";
  const full = path.join(docs, rel);
  const blank = newBundle({ id:"lines-guard", name:"Guard Canvas" });
  const written = await service.writeCanvas(project, rel, { title:"Guard Canvas", source:blank });

  // Agent draws native ink on disk at the SAME revision (`rev` unchanged).
  const tilePng = await inkTilePng("#dc2626");
  const agentBundle = JSON.parse(fs.readFileSync(full, "utf8"));
  agentBundle.assets.push({ kind:"tile", contentType:"image/png", metadata:{ tileKey:"1,0" }, dataBase64:tilePng.toString("base64") });
  fs.writeFileSync(full, JSON.stringify(agentBundle));

  // Local client drew a stroke locally BEFORE pulling/reloading the agent's ink.
  const localStale = newBundle({ id:"lines-guard", name:"Guard Canvas" });
  localStale.assets.push({ kind:"tile", contentType:"image/png", metadata:{ tileKey:"5,5" }, dataBase64:tilePng.toString("base64") });

  // 1. Modern client save with stale sha/contentSig -> 409 canvas_agent_changed, agent tile preserved on disk.
  await assert.rejects(
    service.saveCanvas(project, {
      path:rel,
      source:localStale,
      base:written.base,
      sha:written.sha,
      contentSig:written.contentSig,
      widgetsSig:written.widgetsSig,
    }),
    err => err.status === 409 && err.code === "canvas_agent_changed" && err.body?.reload === true
  );
  let onDisk = JSON.parse(fs.readFileSync(full, "utf8"));
  assert.ok(onDisk.assets.some(a => a.kind === "tile" && a.metadata?.tileKey === "1,0"), "agent ink preserved after rejected modern save");

  // 2. Direct/legacy save WITHOUT sha/contentSig (same rev) -> ALSO 409 canvas_agent_changed, agent tile preserved!
  await assert.rejects(
    service.saveCanvas(project, {
      path:rel,
      source:localStale,
      base:written.base,
    }),
    err => err.status === 409 && err.code === "canvas_agent_changed" && err.body?.reload === true
  );
  onDisk = JSON.parse(fs.readFileSync(full, "utf8"));
  assert.ok(onDisk.assets.some(a => a.kind === "tile" && a.metadata?.tileKey === "1,0"), "agent ink preserved after rejected legacy save");

  // 3. Brand-new blank canvas (client sha="") where agent created file first -> 409 canvas_agent_changed!
  const freshRel = "files/canvas-fresh-guard/canvas.penecho.json";
  const freshFull = path.join(docs, freshRel);
  fs.mkdirSync(path.dirname(freshFull), { recursive:true });
  const freshAgent = newBundle({ id:"lines-fresh-guard", name:"Fresh Guard" });
  freshAgent.assets.push({ kind:"tile", contentType:"image/png", metadata:{ tileKey:"2,1" }, dataBase64:tilePng.toString("base64") });
  fs.writeFileSync(freshFull, JSON.stringify(freshAgent));
  await assert.rejects(
    service.saveCanvas(project, {
      path:freshRel,
      source:newBundle({ id:"lines-fresh-guard", name:"Fresh Guard" }),
      base:"",
      sha:"",
    }),
    err => err.status === 409 && err.code === "canvas_agent_changed"
  );
  const freshOnDisk = JSON.parse(fs.readFileSync(freshFull, "utf8"));
  assert.ok(freshOnDisk.assets.some(a => a.kind === "tile" && a.metadata?.tileKey === "2,1"), "agent ink on new canvas preserved");

  // 4. After client merges agent ink + local stroke and passes current sha/contentSig -> save succeeds!
  const latestSig = service.canvasSigOf(project, rel);
  const merged = JSON.parse(fs.readFileSync(full, "utf8"));
  merged.assets.push({ kind:"tile", contentType:"image/png", metadata:{ tileKey:"5,5" }, dataBase64:tilePng.toString("base64") });
  const saved = await service.saveCanvas(project, {
    path:rel,
    source:merged,
    base:written.base,
    sha:latestSig.sha,
    contentSig:latestSig.contentSig,
    widgetsSig:latestSig.widgetsSig,
  });
  assert.notEqual(saved.base, written.base, "merged save bumps revision");
  onDisk = JSON.parse(fs.readFileSync(full, "utf8"));
  const keys = onDisk.assets.filter(a => a.kind === "tile").map(a => a.metadata?.tileKey).sort();
  assert.deepEqual(keys, ["1,0", "5,5"], "merged save persists both agent ink and local stroke");
});

test("project listings and closed canvases perform zero bundle/asset SHA-256 hashing", async t => {
  const root = makeTempDir(t, "open-canvas-listing-perf-");
  const { service, project, docs } = makeService(root);
  t.after(() => service.close());

  const tilePng = await inkTilePng("#0f766e");
  for (let i = 1; i <= 3; i++) {
    const rel = `files/closed-${i}/canvas.penecho.json`;
    const full = path.join(docs, rel);
    fs.mkdirSync(path.dirname(full), { recursive:true });
    const b = newBundle({ id:`lines-closed-${i}`, name:`Closed ${i}` });
    b.assets.push({ kind:"tile", contentType:"image/png", metadata:{ tileKey:"1,0" }, dataBase64:tilePng.toString("base64") });
    fs.writeFileSync(full, JSON.stringify(b));
  }

  // Spy on bundleInfo directly: must not hash bundle or return sha/contentSig.
  const rawClosed1 = fs.readFileSync(path.join(docs, "files/closed-1/canvas.penecho.json"), "utf8");
  let hashCalls = 0;
  const origCreateHash = crypto.createHash;
  crypto.createHash = function patchedHash(...args) {
    hashCalls++;
    return origCreateHash.apply(this, args);
  };
  try {
    const info = bundleInfo(rawClosed1);
    assert.equal(info.valid, true);
    assert.equal(info.sha, undefined, "bundleInfo does not compute full-file sha");
    assert.equal(info.contentSig, undefined, "bundleInfo does not compute contentSig");
    assert.equal(hashCalls, 0, "bundleInfo performs ZERO crypto hashes");

    // Project listing (stateOf) scanning all 3 closed canvases must NOT populate canvasSigs or hash bundles.
    service.canvasMetas.clear();
    service.canvasSigs.clear();
    const state = service.stateOf(project);
    assert.equal(state.pictures.length, 3);
    assert.equal(service.canvasSigs.size, 0, "closed canvases in project listings never populate open-canvas signature cache");
  } finally {
    crypto.createHash = origCreateHash;
  }

  // Opening/pulling ONLY closed-1 populates canvasSigs for closed-1 ONLY (still 0 for closed-2 and closed-3).
  await service.pullCanvas(project, { path:"files/closed-1/canvas.penecho.json", sources:{}, sha:"" });
  assert.equal(service.canvasSigs.size, 1, "only the pulled open canvas has a cached signature");

  // External cache invalidation via canvasMetas.delete (as Cloud hosted-lines.mjs does on rewritten checkouts) invalidates canvasSigs too.
  const c1Key = service.canvasKey(project, "files/closed-1/canvas.penecho.json");
  const c1Full = path.join(docs, "files/closed-1/canvas.penecho.json");
  const beforeInvalidation = service.canvasSigOf(project, "files/closed-1/canvas.penecho.json");
  service.canvasMetas.delete(c1Key);
  let rereadCount = 0;
  const origRead = fs.readFileSync;
  fs.readFileSync = function patched(target, ...rest) {
    if (String(target) === c1Full) rereadCount++;
    return origRead.call(this, target, ...rest);
  };
  try {
    const afterInvalidation = service.canvasSigOf(project, "files/closed-1/canvas.penecho.json");
    assert.equal(afterInvalidation.sha, beforeInvalidation.sha);
    assert.equal(rereadCount, 1, "canvasMetas.delete invalidates cached open-canvas signature even with identical mtime/size");
  } finally {
    fs.readFileSync = origRead;
  }
});

test("client projectLinesPull reloads open canvas on native ink update, hides welcome, auto-focuses off-screen ink, respects busy/hidden/unsaved guards", async () => {
  const bridge = fs.readFileSync(path.join(ROOT, "src/client/app/project-lines-bridge.js"), "utf8");
  const storage = new Map();
  const pullBodies = [];
  const postBodies = [];
  const getRequests = [];
  let welcomeSyncs = 0, statusMsg = "", renderCount = 0, mergeCalls = 0, showCalls = 0, elsewhereCalls = 0;
  let lastMergeBaseTileKeys = null;

  const tiles = new Map();
  const records = new Map();
  let active = "doc-c2";
  let draftVersion = 1;
  let serverState = {
    exists:true,
    sha:"sha-empty",
    base:"rev-1",
    contentSig:"cs-empty",
    widgetsSig:"ws-empty",
    source:{ id:"lines-c2", name:"Canvas 2", createdAt:100, tileEntries:[], widgets:[], textBoxes:[], images:[] },
    pullMode:"idle",
  };

  const state = {
    theme:"studio",
    language:"en",
    scale:0.2,
    panX:-400,
    panY:-400,
    viewInitialized:true,
    drawing:false,
    navigationLocked:false,
    widgetGesture:null,
    widgetEdit:null,
    pendingWidget:null,
    imageGesture:null,
    selectionGesture:null,
    selection:null,
    textEditors:new Map(),
    widgets:[],
    textBoxes:[],
    images:[],
    animations:[],
    preservedSnapshotAnimations:[],
    nextWidgetId:1,
    userRevision:1,
    currentSnapshotManifestExtensions:{},
  };

  const doc = { id:"doc-c2", stored:{ item:{ id:"lines-c2", name:"Canvas 2", widgets:[], textBoxes:[], images:[] }, tileEntries:[] } };
  records.set("doc-c2", doc);

  const ctx = vm.createContext({
    URL, URLSearchParams, AbortController, encodeURIComponent, console, Math, Number, Array, Object, Map, Set, JSON, Date,
    TILE:512, SIZE:20000, tiles, state,
    localStorage:{
      getItem:k => storage.has(k) ? storage.get(k) : null,
      setItem:(k, v) => storage.set(k, String(v)),
      removeItem:k => storage.delete(k),
    },
    location:{ origin:"https://penecho.ai", href:"https://penecho.ai/canvas/project?shell=1", search:"?shell=1" },
    window:{
      parent:{},
      projectLinesWelcomeSync:() => { welcomeSyncs++; },
    },
    matchMedia:() => ({ matches:true }), // prefers-reduced-motion => synchronous camera focus
    performance:{ now:() => 5000, mark() {} },
    document:{ hidden:false, querySelector:() => null },
    setTimeout, clearTimeout,
    projectLinesInShell:true,
    projectLinesHost:{ account:"acct-1", fetch:(...a) => ctx.fetch(...a), address:p => p },
    projectLinesZh:() => false,
    projectLinesLocal:() => true,
    projectLinesFetch:(...a) => ctx.fetch(...a),
    projectLinesRememberDoc() {},
    projectLinesWasUnsaved:() => false,
    projectLinesUnsavedBase:() => null,
    projectLinesSyncStripAvailability() {},
    setStatus:msg => { statusMsg = msg; },
    setCanvasMode() {},
    setCanvasNavigationLocked:v => { state.navigationLocked = Boolean(v); },
    requestRender:() => { renderCount++; },
    updateCoordinates() {},
    canvasFitViewportSize:() => ({ width:1000, height:800 }),
    canvasDocumentsApplyView:v => {
      if (v && Number.isFinite(v.scale)) {
        state.scale = v.scale; state.panX = v.panX; state.panY = v.panY; state.navigationLocked = Boolean(v.navigationLocked);
      }
    },
    canvasDocuments:{ records, switching:false, get activeId() { return active; } },
    canvasDocumentsDraft:{ savedKey:"doc-c2:1:1" },
    canvasDocumentsDraftKey:() => `${active}:${state.userRevision}:${draftVersion}`,
    canvasDocumentsStartDraft:async () => {},
    canvasDocumentsSettleDraft:async () => {},
    canvasDocumentsRender() {},
    canvasDocumentsScheduleDraft() {},
    canvasDocumentsIsActive:d => d.id === active,
    canvasDocumentsClose:async id => { records.delete(id); active = "blank"; },
    canvasDocumentsRecord:(meta, stored) => ({ id:meta.documentId, stored }),
    canvasDocumentsPersist:async () => {},
    canvasDocumentsActiveSnapshot:() => ({ id:"lines-c2", widgets:state.widgets, textBoxes:state.textBoxes, images:state.images }),
    canvasDocumentsCurrent:() => records.get(active) || null,
    projectLinesBundle:async () => ({
      key:ctx.canvasDocumentsDraftKey(),
      name:"Canvas 2",
      source:{ id:"lines-c2", name:"Canvas 2", tileEntries:[...tiles.keys()].map(k => ({ k, size:100 })), widgets:state.widgets, textBoxes:state.textBoxes, images:state.images },
      png:null,
    }),
    projectLinesShowElsewhere:() => { elsewhereCalls++; },
    canvasDocumentsShow:async (id, _exec, opts = {}) => {
      showCalls++;
      active = id;
      if (opts.replace) {
        const stored = opts.replace;
        doc.stored = stored;
        tiles.clear();
        for (const entry of stored.tileEntries || []) tiles.set(entry.k, { mockCanvas:true, size:entry.blob?.size || 10 });
        state.widgets = [...(stored.item.widgets || [])];
        state.textBoxes = [...(stored.item.textBoxes || [])];
        state.images = [...(stored.item.images || [])];
        // Simulate canvasDocumentsShow applying the bundle's view before bridge restores prevCamera.
        state.scale = 0.5; state.panX = 0; state.panY = 0;
        draftVersion++;
      }
    },
    canvasAgentHash:async s => s.replace(/[^a-z0-9]/gi, "_"),
    readSnapshotBundle:async src => ({
      item:{ id:src.id, name:src.name, createdAt:src.createdAt, widgets:src.widgets || [], textBoxes:src.textBoxes || [], images:src.images || [] },
      tileEntries:(src.tileEntries || []).map(e => ({ k:e.k, blob:{ size:e.size || 100 } })),
    }),
    canvasMergeTileMap:entries => new Map((entries || []).map(e => [e.k, e])),
    canvasMergePixels:async () => new Uint8ClampedArray(4),
    canvasMergeSaves:async ({ base, local, remote }) => {
      mergeCalls++;
      lastMergeBaseTileKeys = base ? [...base.tiles.keys()].sort() : null;
      const mergedTiles = new Map(remote.tiles);
      for (const [k, v] of local.tiles) if (!mergedTiles.has(k)) mergedTiles.set(k, v);
      return { item:remote.item, tiles:mergedTiles, changed:true };
    },
    canvasMergeStored:async merged => ({
      item:merged.item,
      tileEntries:[...merged.tiles.keys()].map(k => ({ k, blob:{ size:120 } })),
    }),
    snapshotExtensionObject:x => ({ ...(x || {}) }),
    enableSnapshotWidgetPlugins:async () => {},
    widgetRecord:w => ({ ...w, pluginId:"general" }),
    pluginEnabled:() => true,
    mountWidget() {},
    unmountWidget() {},
    fetch:async (url, init = {}) => {
      if (url.includes("/canvas/pull")) {
        const body = JSON.parse(init.body || "{}");
        pullBodies.push(body);
        if (serverState.pullMode === "404") return { ok:false, status:404, json:async () => ({}) };
        if (serverState.pullMode === "reload" && body.sha !== serverState.sha) {
          return {
            ok:true, status:200,
            json:async () => ({
              widgets:[], sources:{}, name:"",
              reload:true,
              sha:serverState.sha,
              contentSig:serverState.contentSig,
              widgetsSig:serverState.widgetsSig,
            }),
          };
        }
        return {
          ok:true, status:200,
          json:async () => ({
            widgets:[], sources:{}, name:"",
            sha:serverState.sha,
            contentSig:serverState.contentSig,
            widgetsSig:serverState.widgetsSig,
          }),
        };
      }
      if (init.method === "POST" && !url.includes("/canvas/pull")) {
        const body = JSON.parse(init.body || "{}");
        postBodies.push(body);
        if (body.contentSig && body.contentSig !== serverState.contentSig) {
          return {
            ok:false, status:409,
            json:async () => ({
              error:"canvas_agent_changed",
              code:"canvas_agent_changed",
              reload:true,
              message:"An agent updated this Canvas since this page last loaded it.",
              sha:serverState.sha,
              contentSig:serverState.contentSig,
              widgetsSig:serverState.widgetsSig,
            }),
          };
        }
        serverState = {
          ...serverState,
          base:"rev-2",
          sha:"sha-merged-saved",
          contentSig:"cs-merged-saved",
          source:body.source,
        };
        return {
          ok:true, status:200,
          json:async () => ({
            picture:"files/canvas-2/canvas.png",
            base:serverState.base,
            sha:serverState.sha,
            contentSig:serverState.contentSig,
            widgetsSig:serverState.widgetsSig,
            changed:[],
            widgets:[],
            sources:{},
          }),
        };
      }
      getRequests.push(url);
      return {
        ok:true, status:200,
        json:async () => ({
          exists:serverState.exists,
          sha:serverState.sha,
          base:serverState.base,
          contentSig:serverState.contentSig,
          widgetsSig:serverState.widgetsSig,
          source:serverState.source,
          context:"",
        }),
      };
    },
  });

  vm.runInContext(
    'let projectLinesTarget = { project:"my-canvases", source:"files/canvas-2/canvas.penecho.json", doc:"", title:"Canvas 2", draft:false, fresh:false };\n' +
    'const PROJECT_LINES_GAVE_WAY = Symbol("gave way");\n' +
    sliceBetween(bridge, "  const projectLinesNewRun =", "  // A picture from a project") +
    sliceBetween(bridge, "  // The view belongs to this browser", "  // stop: another Canvas") +
    sliceBetween(bridge, "  function projectLinesBlank()", "  const projectLinesPng =") +
    sliceBetween(bridge, "  // picture: also write the PNG", "  const projectLinesNothingYet =") +
    sliceBetween(bridge, "  const projectLinesNothingYet =", "  // Saves once the pen") +
    sliceBetween(bridge, "  const PROJECT_LINES_PULL_MS =", "  // ---------- The line beside the Canvas ----------") +
    "\nglobalThis.runState = projectLinesRun; globalThis.pullNow = projectLinesPull; globalThis.saveNow = projectLinesSave; globalThis.restoreViewNow = projectLinesRestoreView; globalThis.rememberViewNow = projectLinesRememberView;",
    ctx
  );

  // Setup open blank canvas (like canvas-2 right after first blank save before agent finishes).
  Object.assign(ctx.runState, {
    documentId:"doc-c2",
    snapshotId:"",
    ready:true,
    base:"rev-1",
    sha:"sha-empty",
    contentSig:"cs-empty",
    widgetsSig:"ws-empty",
    savedKey:"doc-c2:1:1",
    pictureKey:"doc-c2:1:1",
  });

  // 1. Transient 404 before snapshotId exists must NOT permanently disable polling!
  serverState.pullMode = "404";
  await ctx.pullNow({ immediate:true });
  assert.equal(ctx.runState.noPull, false, "transient 404 on brand-new blank canvas keeps polling enabled");

  // 2. Hidden tab or dormant canvas makes ZERO network requests (Cloud perf invariant).
  const beforeHidden = pullBodies.length;
  ctx.document.hidden = true;
  await ctx.pullNow({ immediate:true });
  ctx.document.hidden = false;
  ctx.runState.ready = false;
  await ctx.pullNow({ immediate:true });
  ctx.runState.ready = true;
  assert.equal(pullBodies.length, beforeHidden, "hidden or closed canvas performs zero pull requests");

  // 3. Agent draws native raster ink tiles (1,0 and 1,1) on canvas-2 while open at 20% looking at empty space!
  ctx.runState.snapshotId = "lines-c2";
  serverState = {
    exists:true,
    sha:"sha-flow",
    base:"rev-1",
    contentSig:"cs-flow",
    widgetsSig:"ws-empty",
    source:{
      id:"lines-c2",
      name:"Canvas 2",
      createdAt:100,
      tileEntries:[{ k:"1,0", size:2400 }, { k:"1,1", size:2100 }],
      widgets:[],
      textBoxes:[],
      images:[],
    },
    pullMode:"reload",
  };

  // While user has an active selection, reload is deferred without losing sha!
  state.selection = { x:0, y:0, w:100, h:100 };
  await ctx.pullNow({ immediate:true });
  assert.equal(showCalls, 0, "never reloads while selection is active");
  assert.equal(ctx.runState.sha, "sha-empty", "sha stays old so next idle pull retries reload");
  state.selection = null;

  // Now idle -> pull reloads native ink, hides welcome, and auto-focuses from 20% to frame tiles (1,0)+(1,1)!
  await ctx.pullNow({ immediate:true });
  assert.equal(showCalls, 1, "reloaded open canvas in place");
  assert.equal(getRequests.length, 1, "fetched full bundle exactly once on reload:true");
  assert.equal(tiles.has("1,0") && tiles.has("1,1"), true, "native raster tiles loaded onto live canvas");
  assert.equal(ctx.runState.sha, "sha-flow");
  assert.equal(ctx.runState.contentSig, "cs-flow");
  assert.ok(welcomeSyncs >= 1, "triggered welcome overlay sync to hide #canvasWelcome");
  assert.match(statusMsg, /AI drew on this Canvas/);
  assert.ok(state.scale > 0.35, `auto-focused scale (${state.scale}) zoomed in from 20%`);
  const left = state.panX + 512 * state.scale;
  const right = left + 512 * state.scale;
  const top = state.panY + 0 * state.scale;
  const bottom = top + 1024 * state.scale;
  assert.ok(left >= 0 && right <= 1000 && top >= 60 && bottom <= 740, `flowchart framed cleanly inside clear viewport (${left}..${right}, ${top}..${bottom})`);

  // 4. Subsequent poll with updated sha does ZERO extra GET /canvas requests!
  await ctx.pullNow({ immediate:true });
  assert.equal(getRequests.length, 1, "next poll with matching sha fetches nothing");

  // 5. If user has unsaved local edits when agent draws more ink, merge uses run.baseStored (NOT draft-overwritten doc.stored) and preserves user work!
  tiles.set("5,5", { mockCanvas:true, size:99 });
  // Simulate canvasDocumentsFlushDraft overwriting doc.stored with the user's unsaved tile before reload!
  doc.stored = { item:doc.stored.item, tileEntries:[...doc.stored.tileEntries, { k:"5,5", blob:{ size:99 } }] };
  state.userRevision = 2; // makes projectLinesBehind().file === true!
  serverState = {
    ...serverState,
    sha:"sha-flow-2",
    contentSig:"cs-flow-2",
    source:{
      ...serverState.source,
      tileEntries:[{ k:"1,0", size:2400 }, { k:"1,1", size:2100 }, { k:"2,0", size:1800 }],
    },
  };
  await ctx.pullNow({ immediate:true });
  assert.equal(mergeCalls, 1, "used canvasMergeSaves to preserve unsaved local edits");
  assert.deepEqual(lastMergeBaseTileKeys, ["1,0", "1,1"], "3-way merge base stayed at clean baseStored instead of draft-mutated doc.stored");
  assert.equal(tiles.has("5,5"), true, "user's unsaved local tile preserved");
  assert.equal(tiles.has("2,0"), true, "agent's new tile added");
  assert.equal(ctx.runState.savedKey, "", "merged result remains marked unsaved so autosave persists it");

  // 5b. Local save racing BEFORE pull/reload hits 409 canvas_agent_changed -> merges agent ink + retries save cleanly!
  tiles.set("6,6", { mockCanvas:true, size:88 });
  state.userRevision = 3;
  serverState = {
    ...serverState,
    sha:"sha-flow-3",
    contentSig:"cs-flow-3",
    source:{
      ...serverState.source,
      tileEntries:[{ k:"1,0", size:2400 }, { k:"1,1", size:2100 }, { k:"2,0", size:1800 }, { k:"3,0", size:1500 }],
    },
  };
  await ctx.saveNow({ picture:false, quiet:false });
  assert.equal(postBodies.length, 2, "initial stale POST hit 409 canvas_agent_changed, then retried POST with merged bundle");
  assert.equal(postBodies[0].contentSig, "cs-flow-2");
  assert.equal(postBodies[1].contentSig, "cs-flow-3");
  assert.equal(elsewhereCalls, 0, "agent merge never triggers multi-tab conflict banner");
  const savedTileKeys = postBodies[1].source.tileEntries.map(e => e.k).sort();
  assert.deepEqual(savedTileKeys, ["1,0", "1,1", "2,0", "3,0", "5,5", "6,6"], "retried save includes both user's strokes and agent's new ink");
  assert.equal(tiles.has("3,0"), true, "live canvas shows agent's new ink immediately after save-merge");
  assert.equal(ctx.runState.base, "rev-2");
  assert.equal(ctx.runState.sha, "sha-merged-saved");

  // 6. Reopening a canvas whose localStorage saved a blank:true camera at 20% ignores stale blank camera and frames content!
  tiles.delete("5,5");
  tiles.delete("6,6");
  tiles.delete("2,0");
  tiles.delete("3,0");
  storage.set("penecho-lines-view:doc-c2", JSON.stringify({ version:1, scale:0.2, panX:-400, panY:-400, navigationLocked:false, blank:true }));
  state.scale = 0.2; state.panX = -400; state.panY = -400;
  ctx.restoreViewNow();
  assert.ok(state.scale > 0.35, `stale blank camera ignored on reopen; framed content at scale=${state.scale}`);

  // 7. Reopening a canvas with a deliberate non-blank saved camera preserves it exactly.
  storage.set("penecho-lines-view:doc-c2", JSON.stringify({ version:1, scale:0.75, panX:-120, panY:-80, navigationLocked:false }));
  state.scale = 0.2; state.panX = 0; state.panY = 0;
  ctx.restoreViewNow();
  assert.deepEqual([state.scale, state.panX, state.panY], [0.75, -120, -80], "explicit non-blank camera preserved on reopen");
  assert.ok(renderCount >= 1);
});
