require("../helpers/safety.js");
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const ROOT = path.join(__dirname, "../..");
const readApp = file => require("../helpers/source.js").source(`apps/web/canvas/app/${file}`);
const readLines = file => require("../helpers/source.js").page(file);

function clientFunction(file, name) {
  const source = readApp(file);
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing ${name} in ${file}`);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`unterminated ${name}`);
}

function makeMemoryDb(records) {
  return {
    transaction(_name, mode) {
      const tx = { error: null };
      tx.objectStore = () => ({
        getAll: () => ({ value: [...records.values()] }),
        get: id => ({ value: records.get(id) }),
        put: value => {
          queueMicrotask(() => {
            records.set(value.id, structuredClone(value));
            tx.oncomplete?.();
          });
        },
        delete: id => {
          records.delete(id);
          queueMicrotask(() => tx.oncomplete?.());
          return { value: undefined };
        },
      });
      if (mode === "readonly") queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  };
}

function makeCanvasDocsHarness() {
  const records = new Map();
  const blobCalls = [];
  const state = {
    language: "en",
    theme: "light",
    userRevision: 1,
    snapshotSavedRevision: 0,
    currentSnapshotId: null,
    currentSnapshotLocation: null,
    currentSnapshotName: "Perf",
    currentSnapshotProjectId: null,
    currentSnapshotRevisionId: null,
    currentSnapshotBundleExtensions: {
      penechoDocument: {
        version: 1,
        documentId: "doc-perf",
        title: "Perf",
        bindings: [],
        locators: [],
        processor: { kind: "penecho" },
      },
    },
    currentSnapshotManifestExtensions: {},
    currentSnapshotPreservedAssets: [],
    widgets: [],
    textBoxes: [],
    images: [],
    preservedSnapshotAnimations: [],
    animations: [],
    history: [],
    future: [],
    historyBefore: new Map(),
    nextWidgetId: 1,
    nextTextBoxId: 1,
    nextImageId: 1,
    scale: 1,
    panX: 0,
    panY: 0,
    inkColor: "#111",
    aiFont: "sans-serif",
    inkBounds: new Map(),
    paint: { paper: "#ffffff" },
  };
  let encodeHook = null;
  const tiles = new Map();
  const ctx = vm.createContext({
    PenEchoCanvasFilePatch: require("../../packages/shared/canvas-file-patch"),
    SIZE: 32768,
    TILE: 512,
    MAX_HISTORY: 50,
    state,
    tiles,
    crypto: crypto.webcrypto,
    TextEncoder,
    TextDecoder,
    Blob,
    URL,
    Event,
    CustomEvent,
    structuredClone,
    queueMicrotask,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    performance,
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      hidden: false,
      createElement: () => ({ width: 512, height: 512, getContext: () => ({}) }),
    },
    window: { PENECHO_CONFIG: {}, dispatchEvent: () => true },
    location: { origin: "http://127.0.0.1", search: "", href: "http://127.0.0.1/" },
    WebSocket: { OPEN: 1 },
    addEventListener: () => {},
    requestResult: async req => Object.hasOwn(req, "value") ? req.value : new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); }),
    indexedDB: { open: () => { throw Error("unexpected IndexedDB open"); } },
    allSnapshots: async () => [],
    fetch: async () => ({ ok: true, json: async () => ({ canvases: [] }) }),
    authenticatedApiHeaders: () => ({}),
    readSnapshot: async () => null,
    widgetRecord: v => ({ ...v }),
    widgetUsesHtmlCopySource: () => false,
    renderedTextBoxRecord: async v => ({ ...v }),
    canvasAgentHash: async v => crypto.createHash("sha256").update(String(v)).digest("hex"),
    canvasAgentAssertToolExecution: () => {},
    canvasAgentMutationIdle: () => {},
    canvasAgentBeginMutation: () => () => {},
    canvasAgentObject: () => null,
    canvasAgentCreate: async () => ({ receipts: [] }),
    canvasAgentReplaceWidget: async () => {},
    canvasAgentEdit: async () => {},
    canvasAgentBox: () => ({ x: 0, y: 0, w: 10, h: 10 }),
    canvasAgentAllObjects: () => [],
    canvasAgentContentBounds: () => null,
    canvasAgentPlacementBox: (w, h) => ({ x: 0, y: 0, w, h }),
    canvasAgentInternalRect: b => b,
    canvasAgentFramePlan: () => ({ scale: 1 }),
    canvasAgentFrameRegion: () => {},
    canvasAgentViewFacts: () => ({}),
    canvasAgentSelectionIds: () => [],
    canvasAgentSyncState: () => {},
    canvasAgentSyncAutomaticAIStatus: () => {},
    canvasAgentCanvasDidChange: () => {},
    canvasAgentCapture: async () => ({}),
    canvasAgentInput: { value: "" },
    canvasAgent: { attachments: [], references: [], inkPresent: false },
    canvasAgentResizeInput: () => {},
    canvasAgentSyncPromptSuggestions: () => {},
    visibleInkBounds: () => null,
    viewportRect: () => ({ x: 0, y: 0, w: 1200, h: 800 }),
    intersection: (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y,
    unionDirtyBounds: (a, b) => a || b,
    save: () => {},
    requestRender: () => {},
    render: () => {},
    serializedWidgets: () => [],
    storedTextBoxes: () => [],
    storedImages: () => [],
    serializedAnimations: () => [],
    imageHistoryState: () => [],
    textBoxHistoryState: () => [],
    positionWidget: () => {},
    unmountWidget: () => {},
    restoreCanvasObjectFrontKinds: () => {},
    snapshotExtensionObject: v => structuredClone(v || {}),
    snapshotPreservedAssets: v => structuredClone(v || []),
    finalizeCanvasForSnapshot: async () => {},
    canvasBlob: async canvas => {
      blobCalls.push(canvas.id);
      if (encodeHook) await encodeHook(canvas);
      return new Blob([`png:${canvas.id}:${canvas.ver || 0}`], { type: "image/png" });
    },
    cloneCanvas: v => v,
    offscreen: () => ({ getContext: () => ({ drawImage: () => {}, clearRect: () => {} }) }),
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
    dataUrlBlob: () => new Blob([], { type: "image/png" }),
    writeClipboardText: async () => true,
    peButton: () => {},
    requestWidgetSnapshot: () => {},
    stopActiveAutomaticAI: () => {},
    schedule: () => {},
    clearTextEditors: () => {},
    invalidateRecognition: () => {},
    cancelPendingForRevision: () => {},
    cancelSelection: () => {},
    clearSharpOverlays: () => {},
    enableSnapshotWidgetPlugins: async () => {},
    decodeSnapshotTilesInBatches: async () => new Map(),
    decodeSnapshotImagesInBatches: async () => [],
    releaseSnapshotTileCanvases: () => {},
    setCanvasMode: () => {},
    pluginEnabled: () => true,
    visibleWidgets: () => [],
    restoreAnimations: () => {},
    restoreWidgets: () => {},
    restoreImages: () => {},
    restoreTextBoxes: async () => {},
    applyTheme: () => {},
    updateCoordinates: () => {},
    setCanvasNavigationLocked: () => {},
    snapshotLoadInProgress: false,
    plotObjectImage: async () => {},
    mcpPlotView: () => ({}),
    mcpPrimitiveLayout: () => ({}),
    mcpPrimitiveRaster: () => ({}),
  });
  const scripts = ["document-identity.js", "mcp-runtime.js", "canvas-documents.js"].map(readApp).join("\n");
  vm.runInContext(
    `${clientFunction("core.js", "canvasClientId")}\n${[
      "resetCanvasDefaultMode",
      "snapshotCanvasObjectExtensions",
      "restoreSnapshotCanvasObjectOrder",
      "currentCanvasDisplayName",
      "currentCanvasNeedsAgentName",
      "applyCurrentCanvasGeneratedName",
    ].map(n => clientFunction("persistence.js", n)).join("\n")}\n${scripts}\nglobalThis.__docsApi = {
      canvasDocuments,
      canvasDocumentsDraft,
      canvasDocumentsCurrent,
      canvasDocumentsFlushDraft,
      canvasDocumentsTileEntries: typeof canvasDocumentsTileEntries === "function" ? canvasDocumentsTileEntries : undefined,
      canvasMarkTileDirty: typeof canvasMarkTileDirty === "function" ? canvasMarkTileDirty : undefined,
      canvasResetTileCache: typeof canvasResetTileCache === "function" ? canvasResetTileCache : undefined,
      dirtyTiles: typeof dirtyTiles !== "undefined" ? dirtyTiles : undefined,
      tileBlobCache: typeof tileBlobCache !== "undefined" ? tileBlobCache : undefined,
    };`,
    ctx,
  );
  Object.assign(ctx, ctx.__docsApi);
  ctx.canvasDocuments.db = makeMemoryDb(records);
  ctx.canvasDocumentsCurrent();
  ctx.canvasDocumentsDraft.ready = true;
  return {
    ctx,
    state,
    tiles,
    records,
    blobCalls,
    setEncodeHook(fn) { encodeHook = fn; },
  };
}

function makeShellAndComposerHarness({ pending = null, onLoadState = null, onSend = null, onLightbox = null, fetch: customFetch = null, Image: customImage = null, setTimeout: customSetTimeout = null, clearTimeout: customClearTimeout = null } = {}) {
  const { window: domWin, document } = parseHTML(`<!doctype html><html><body>
    <div id="canvasStage"></div>
    <form class="composer" data-comp="conv-p1-line1" data-on="docs" data-preview="0">
      <div class="cmp-files" id="files-conv-p1-line1" hidden></div>
      <textarea class="cmp-input" id="cmp-conv-p1-line1"></textarea>
    </form>
  </body></html>`);

  const storage = new Map();
  if (pending) storage.set("penecho-lines-drawing", JSON.stringify(pending));
  const sessionStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: k => { storage.delete(k); },
  };

  let blobSeq = 0;
  const createdUrls = new Map();
  const revokedUrls = [];
  const FakeURL = class extends URL {
    static createObjectURL(blob) {
      const u = `blob:http://127.0.0.1/opt-${++blobSeq}`;
      createdUrls.set(u, blob);
      return u;
    }
    static revokeObjectURL(u) {
      revokedUrls.push(u);
    }
  };

  const listeners = new Map();
  const addEventListener = (type, fn) => {
    const arr = listeners.get(type) || [];
    arr.push(fn);
    listeners.set(type, arr);
  };
  const dispatchMessage = (data, source) => {
    const ev = { origin: "http://127.0.0.1", source, data };
    for (const fn of listeners.get("message") || []) fn(ev);
  };

  const toasts = [];
  const loadStateCalls = [];
  const postedToFrame = [];
  const fakeFrameWin = {
    postMessage(msg) { postedToFrame.push(msg); },
    projectLinesInShell: true,
  };
  const lightboxCalls = [];

  const S = {
    cur: "p1",
    route: { view: "home" },
    comp: {},
    data: {
      p1: {
        id: "p1",
        name: "Project 1",
        files: [],
        pictures: [],
        lines: [],
        landed: [],
        backlog: [],
      },
    },
    underCanvasMissed: false,
    quickStart: false,
    newPage: false,
    shelfPage: false,
    hashWrite: "",
  };

  const ctx = vm.createContext({
    window: null,
    document,
    location: { origin: "http://127.0.0.1", href: "http://127.0.0.1/projects.html#p1", hash: "#p1", assign() {} },
    history: { replaceState() {}, pushState() {}, back() {}, go() {} },
    navigator: { platform: "MacIntel", userAgent: "Mac", connection: {} },
    sessionStorage,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    URL: FakeURL,
    URLSearchParams,
    Blob,
    Map,
    Set,
    WeakMap,
    Promise,
    Error,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    parseFloat,
    setTimeout: customSetTimeout || setTimeout,
    clearTimeout: customClearTimeout || clearTimeout,
    queueMicrotask,
    requestAnimationFrame: fn => { fn(0); return 1; },
    getComputedStyle: () => ({ lineHeight: "22px", paddingTop: "0px", paddingBottom: "0px" }),
    matchMedia: () => ({ matches: false }),
    addEventListener,
    EMBED: false,
    HOSTED: false,
    S,
    ACT: {},
    $: (sel, root = document) => root.querySelector(sel),
    $$: (sel, root = document) => [...root.querySelectorAll(sel)],
    esc: s => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    ic: () => "<i></i>",
    FILE_ICON: () => "file",
    fmtSize: n => `${n} B`,
    uid: p => `${p}-${Math.random().toString(36).slice(2, 6)}`,
    project: id => S.data[id || S.cur] || null,
    summaryOf: id => (id === "p1" ? { id: "p1", name: "Project 1" } : null),
    pathFor: id => `/api/lines/projects/${encodeURIComponent(id)}`,
    apiUrl: u => u,
    listsFiles: () => false,
    fileEntry: (p, filePath) => (p?.files || []).find(f => f.path === filePath),
    assetUrl: (p, src) => {
      if (/^(data:|blob:)/.test(src)) return src;
      const entry = (p?.files || []).find(f => f.path === src);
      return entry ? `/api/lines/projects/${encodeURIComponent(p.id)}/file?path=${encodeURIComponent(entry.path)}&v=${Math.round(entry.mtime)}` : "";
    },
    canvasByPath: () => null,
    detectPath: () => ({ kind: "note", stay: true }),
    can: () => true,
    toast: msg => { toasts.push(msg); },
    renderRail: () => {},
    render: () => {},
    syncHash: () => {},
    routeToHash: () => "p1",
    hashToRoute: () => ({ cur: "p1", route: { view: "home" } }),
    go: () => {},
    refreshAfterChange: () => {},
    openLightbox: (p, item, opts) => {
      lightboxCalls.push({ p, item, opts });
      onLightbox?.(p, item, opts);
    },
    loadState: async (id, opts) => {
      loadStateCalls.push({ id, opts });
      if (onLoadState) return onLoadState(id, opts);
      return false;
    },
    uploadFiles: async (p, files) => files.map(f => ({ path: f.path || "uploaded.png", name: f.name, type: f.type })),
    lineBoxHelpers: () => ({ challengers: [], skills: [] }),
    ...(customFetch ? { fetch: customFetch } : {}),
    ...(customImage ? { Image: customImage } : {}),
  });
  ctx.window = ctx;
  ctx.top = ctx;

  vm.runInContext(readLines("canvas-shell.js"), ctx, { filename: "canvas-shell.js" });
  vm.runInContext(readLines("composer.js"), ctx, { filename: "composer.js" });
  Object.assign(ctx, vm.runInContext("({ comp, SEND, syncComposer, sendComposer, previewBoxImage, reconcileDrawing, takeBox, backInBox, PREVIEW_BLOB_URLS })", ctx));

  // Install fake iframe inside #canvasStage so canvas-shell accepts messages from fakeFrameWin.
  const stage = document.getElementById("canvasStage");
  const frame = document.createElement("iframe");
  Object.defineProperty(frame, "contentWindow", { value: fakeFrameWin, configurable: true });
  stage.append(frame);
  // Seed shell state as open & active on (p1, files/_incoming/drawing-1.penecho.json)
  // by invoking open() with a stubbed makeFrame or sending ready after open.
  ctx.PenEchoCanvasShell.open({ project: "p1", source: "files/_incoming/drawing-1.penecho.json", draft: true, back: "p1" }, { pushHistory: false });
  // Attach fakeFrameWin onto the created #canvasFrame element
  const realFrame = stage.querySelector("#canvasFrame");
  Object.defineProperty(realFrame, "contentWindow", { value: fakeFrameWin, configurable: true });
  dispatchMessage({ source: "penecho-canvas-shell", ready: true, project: "p1", canvas: "files/_incoming/drawing-1.penecho.json" }, fakeFrameWin);

  if (onSend) ctx.SEND.docs = onSend;

  return {
    ctx,
    document,
    S,
    stage,
    fakeFrameWin,
    toasts,
    loadStateCalls,
    postedToFrame,
    createdUrls,
    revokedUrls,
    lightboxCalls,
    storage,
    dispatchMessage: data => dispatchMessage({ source: "penecho-canvas-shell", ...data }, fakeFrameWin),
  };
}

test("1. dirty-tile tracking encodes only 1 modified tile out of 10 during flush and reuses 9 cached blobs", async () => {
  const h = makeCanvasDocsHarness();
  for (let i = 0; i < 10; i++) {
    const k = `${i},0`;
    h.tiles.set(k, { id: k, ver: 1 });
    assert.equal(typeof h.ctx.canvasMarkTileDirty, "function", "canvasMarkTileDirty must be defined");
    h.ctx.canvasMarkTileDirty(k);
  }

  // Initial flush encodes all 10 tiles once and caches them.
  h.state.userRevision++;
  await h.ctx.canvasDocumentsFlushDraft();
  assert.equal(h.blobCalls.length, 10, "first flush encodes all 10 tiles");
  const firstEntries = new Map(h.ctx.canvasDocumentsCurrent().stored.tileEntries.map(e => [e.k, e.blob]));
  assert.equal(firstEntries.size, 10);

  // Mutate only 1 of the 10 tiles.
  h.blobCalls.length = 0;
  h.tiles.get("3,0").ver = 2;
  h.ctx.canvasMarkTileDirty("3,0");
  h.state.userRevision++;
  await h.ctx.canvasDocumentsFlushDraft();

  assert.deepEqual(h.blobCalls, ["3,0"], "only the 1 dirty tile is re-encoded via canvasBlob");
  const secondEntries = new Map(h.ctx.canvasDocumentsCurrent().stored.tileEntries.map(e => [e.k, e.blob]));
  for (let i = 0; i < 10; i++) {
    const k = `${i},0`;
    if (k === "3,0") assert.notEqual(secondEntries.get(k), firstEntries.get(k), "dirty tile gets a fresh Blob");
    else assert.equal(secondEntries.get(k), firstEntries.get(k), `untouched tile ${k} reuses cached Blob reference`);
  }

  // canvasDocumentsTileEntries() reuses all 10 cached blobs with 0 encodes when nothing changed.
  h.blobCalls.length = 0;
  const reused = await h.ctx.canvasDocumentsTileEntries();
  assert.equal(h.blobCalls.length, 0, "canvasDocumentsTileEntries reuses all cached blobs");
  assert.equal(reused.length, 10);

  // Mid-encode re-dirty keeps the tile dirty instead of caching a stale blob.
  h.blobCalls.length = 0;
  h.tiles.get("4,0").ver = 2;
  h.ctx.canvasMarkTileDirty("4,0");
  let reDirtied = false;
  h.setEncodeHook(async c => {
    if (c.id === "4,0" && !reDirtied) {
      reDirtied = true;
      c.ver = 3;
      h.ctx.canvasMarkTileDirty("4,0");
    }
  });
  await h.ctx.canvasDocumentsTileEntries();
  h.setEncodeHook(null);
  assert.equal(h.ctx.dirtyTiles.has("4,0"), true, "re-dirty mid-encode preserves dirty flag");

  // Deleting a tile removes it from tileBlobCache; canvasResetTileCache & epoch change clear cache.
  h.tiles.delete("9,0");
  h.ctx.canvasMarkTileDirty("9,0");
  h.blobCalls.length = 0;
  const afterDelete = await h.ctx.canvasDocumentsTileEntries();
  assert.equal(afterDelete.length, 9);
  assert.equal(h.ctx.tileBlobCache.has("9,0"), false);

  h.ctx.canvasResetTileCache();
  assert.equal(h.ctx.tileBlobCache.size, 0);
  assert.equal(h.ctx.dirtyTiles.size, 0);
});

test("2. leaving modified Canvas in shell mode emits previewReady Blob & hides #canvasStage before POST /canvas resolves", async () => {
  // Verify bridge emits previewReady + leave + left:true immediately before POST /canvas resolves,
  // and emits saveFinished once POST /canvas resolves (and blank/unchanged skips POST /canvas).
  const parentMessages = [];
  let resolvePost;
  let postCount = 0;
  const tiles = new Map([["0,0", { id: "0,0" }]]);
  const state = {
    language: "en",
    theme: "light",
    userRevision: 2,
    scale: 1,
    panX: 0,
    panY: 0,
    navigationLocked: false,
    widgets: [],
    textBoxes: [],
    images: [],
    animations: [],
    preservedSnapshotAnimations: [],
    currentSnapshotManifestExtensions: {},
    currentSnapshotPreservedAssets: [],
    drawing: false,
    paint: { paper: "#ffffff" },
  };
  let finalized = 0;
  const assignedUrls = [];

  function runBridge(inShell) {
    parentMessages.length = 0;
    postCount = 0;
    finalized = 0;
    assignedUrls.length = 0;
    const msgListeners = [];
    const ctx = vm.createContext({
      window: null,
      parent: { postMessage: msg => parentMessages.push(msg) },
      location: {
        origin: "http://127.0.0.1",
        href: `http://127.0.0.1/index.html?${inShell ? "shell=1&" : ""}linesProject=p1&linesCanvas=files%2F_incoming%2Fdrawing-1.penecho.json&linesDraft=1&linesBack=p1`,
        search: `?${inShell ? "shell=1&" : ""}linesProject=p1&linesCanvas=files%2F_incoming%2Fdrawing-1.penecho.json&linesDraft=1&linesBack=p1`,
        pathname: "/index.html",
        hash: "",
        assign: u => assignedUrls.push(u),
        reload() {},
      },
      history: { replaceState() {}, go() {} },
      document: {
        readyState: "complete",
        body: { classList: { add() {}, toggle() {} }, append() {} },
        documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, style: { setProperty() {} } },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        createElement: () => ({ width: 320, height: 213, getContext: () => ({ drawImage() {}, fillRect() {} }), setAttribute() {}, addEventListener() {}, append() {} }),
        hidden: false,
      },
      addEventListener: (type, fn) => { if (type === "message") msgListeners.push(fn); },
      matchMedia: () => ({ matches: false }),
      URL,
      URLSearchParams,
      Blob,
      Map,
      Set,
      Promise,
      Error,
      Math,
      Date,
      Number,
      String,
      Boolean,
      Array,
      Object,
      JSON,
      Symbol,
      AbortController,
      AbortSignal,
      performance: { now: () => Date.now(), mark() {} },
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      queueMicrotask,
      requestAnimationFrame: fn => { fn(0); return 1; },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      FileReader: class {
        readAsDataURL() {
          queueMicrotask(() => {
            this.result = "data:image/png;base64,AA==";
            this.onload?.();
          });
        }
      },
      SERVER_DEFAULT_PROJECT_ID: "default",
      TILE: 512,
      SIZE: 32768,
      state,
      tiles,
      canvasDocuments: { activeId: "doc-1", epoch: 1, records: new Map([["doc-1", { id: "doc-1", stored: { item: { id: "s1" }, tileEntries: [] } }]]) },
      canvasDocumentsDraft: { ready: true, savedKey: "doc-1:1:0", commitVersion: 0 },
      canvasDocumentsDraftKey: () => `doc-1:${state.userRevision}:0`,
      canvasDocumentsDraftBusy: () => false,
      canvasDocumentsCurrent: () => ({ id: "doc-1", stored: { item: { id: "s1" }, tileEntries: [] } }),
      canvasDocumentsFlushDraft: async () => {},
      canvasDocumentsSettleDraft: async (_t, opts) => { if (opts?.finalize) finalized++; },
      canvasDocumentsClose: async () => {},
      canvasDocumentsTileEntries: async () => [{ k: "0,0", blob: new Blob(["tile"], { type: "image/png" }) }],
      finalizeCanvasForSnapshot: async () => { finalized++; },
      snapshotPreview: (w, h) => ({ width: w, height: h }),
      snapshotPreviewBlob: async () => new Blob(["thumb"], { type: "image/webp" }),
      canvasBlob: async (canvas, mime = "image/png") => new Blob([`img:${canvas?.width || 0}x${canvas?.height || 0}`], { type: mime }),
      dataUrlBlob: () => new Blob(["1px"], { type: "image/png" }),
      prepareVisibleWidgetSnapshots: async () => {},
      renderExportCanvas: async () => ({ width: 800, height: 600 }),
      serializedAnimations: () => [],
      serializedWidgets: () => [],
      storedTextBoxes: () => [],
      storedImages: () => [],
      snapshotCanvasObjectExtensions: () => ({}),
      snapshotExtensionObject: v => ({ ...(v || {}) }),
      snapshotPreservedAssets: v => [...(v || [])],
      serverSnapshotPayload: async (item, entries) => ({ item, tileCount: entries.length }),
      currentCanvasDisplayName: () => "Drawing",
      selectionAIBusy: () => false,
      canvasFitViewportSize: () => ({ width: 1200, height: 800 }),
      setStatus: () => {},
      t: k => k,
      fetch: async (url, init) => {
        if (init?.method === "POST") {
          postCount++;
          return new Promise(resolve => {
            resolvePost = answer => resolve({
              ok: true,
              status: 200,
              json: async () => answer,
            });
          });
        }
        return { ok: true, status: 200, json: async () => ({ exists: false }) };
      },
    });
    ctx.window = ctx;
    if (inShell) ctx.window.projectLinesInShell = true;
    else ctx.parent = ctx;

    // Load project-lines-bridge.js without auto-running projectLinesStart()
    const bridgeSrc = readApp("project-lines-bridge.js");
    const cut = bridgeSrc.indexOf("  // Editing a picture needs the initialized editor");
    vm.runInContext(`${bridgeSrc.slice(0, cut)}\nglobalThis.__bridgeApi = { get run() { return projectLinesRun; }, projectLinesLeave, projectLinesBundle };`, ctx, { filename: "project-lines-bridge.js" });
    ctx.__bridgeApi.run.ready = true;
    ctx.__bridgeApi.run.documentId = "doc-1";
    ctx.__bridgeApi.run.savedKey = "doc-1:1:0";
    ctx.__bridgeApi.run.pictureKey = "doc-1:1:0";
    ctx.projectLinesRun = ctx.__bridgeApi.run;
    ctx.projectLinesLeave = ctx.__bridgeApi.projectLinesLeave;
    ctx.projectLinesBundle = ctx.__bridgeApi.projectLinesBundle;
    return { ctx, msgListeners };
  }

  // (a) Shell mode: modified Canvas emits previewReady + hides #canvasStage BEFORE POST /canvas resolves
  const { ctx } = runBridge(true);
  const shell = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
  });
  assert.equal(shell.stage.hidden, false, "#canvasStage starts visible");

  await ctx.projectLinesLeave("/projects.html#p1");
  assert.equal(finalized, 1, "editor/selection finalized before preview");
  const previewMsg = parentMessages.find(m => m.previewReady);
  assert.ok(previewMsg, "previewReady emitted before POST /canvas resolves");
  assert.ok(previewMsg.previewReady.blob instanceof Blob, "previewReady includes a Blob");
  assert.equal(previewMsg.leave, "/projects.html#p1");
  assert.equal(previewMsg.left, true);

  // Deliver previewReady to shell while POST /canvas is still unresolved!
  shell.dispatchMessage(previewMsg);
  assert.equal(shell.ctx.PenEchoCanvasShell.active, false);
  assert.equal(shell.document.body.classList.contains("canvas-open"), false, "body.canvas-open removed immediately on previewReady");
  assert.equal(shell.stage.hidden, false, "#canvasStage stays laid out offscreen (.is-warming) while background save runs");
  assert.equal(shell.stage.classList.contains("is-warming"), true, "#canvasStage has .is-warming while background save runs");
  assert.equal(shell.stage.hasAttribute("inert"), true, "#canvasStage is inert while background save runs");

  // Now let background POST /canvas finish and verify saveFinished arrives
  // Wait a microtask/tick for background save to reach fetch POST
  for (let i = 0; i < 20 && !resolvePost; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(postCount, 1, "background POST /canvas started asynchronously");
  resolvePost({
    picture: "files/_incoming/drawing-1.png",
    pictureMtime: 1700000123456,
    pictureSize: 43210,
    base: "rev-2",
    sha: "sha-2",
  });
  for (let i = 0; i < 20 && !parentMessages.some(m => m.saveFinished); i++) await new Promise(r => setTimeout(r, 5));
  const finishedMsg = parentMessages.find(m => m.saveFinished);
  assert.ok(finishedMsg, "saveFinished emitted after background POST /canvas resolves");
  assert.equal(finishedMsg.saveFinished.saveId, previewMsg.previewReady.saveId);
  assert.equal(finishedMsg.saveFinished.pictureMtime, 1700000123456);
  assert.equal(finishedMsg.saveFinished.pictureSize, 43210);

  // Delivering saveFinished hides #canvasStage and clears .is-warming
  shell.dispatchMessage(finishedMsg);
  assert.equal(shell.stage.hidden, true, "#canvasStage hides once background save finishes");
  assert.equal(shell.stage.classList.contains("is-warming"), false, ".is-warming removed once background save finishes");

  // (b) Blank/unchanged fast-close: zero POST /canvas and zero previewReady
  const unchanged = runBridge(true);
  unchanged.ctx.projectLinesRun.savedKey = unchanged.ctx.canvasDocumentsDraftKey();
  unchanged.ctx.projectLinesRun.pictureKey = unchanged.ctx.canvasDocumentsDraftKey();
  await unchanged.ctx.projectLinesLeave("/projects.html#p1");
  assert.equal(postCount, 0, "unchanged canvas makes zero POST /canvas calls");
  assert.equal(parentMessages.some(m => m.previewReady), false, "unchanged canvas emits no fake previewReady");
  assert.equal(parentMessages.some(m => m.left === true && m.leave === "/projects.html#p1"), true);

  // (c) Standalone (!projectLinesInShell): awaits synchronous POST /canvas before location.assign
  resolvePost = null;
  const standalone = runBridge(false);
  let leaveDone = false;
  const leaveP = standalone.ctx.projectLinesLeave("/projects.html#p1").then(() => { leaveDone = true; });
  for (let i = 0; i < 20 && !resolvePost; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(assignedUrls.length, 0, "standalone mode does not navigate before save completes");
  assert.equal(leaveDone, false);
  resolvePost({ picture: "files/_incoming/drawing-1.png", base: "rev-3" });
  await leaveP;
  assert.equal(assignedUrls.length, 1, "standalone mode navigates after save completes");
});

test("3. composer renders blob: preview immediately, fences Send until saveFinished, swaps to &v=&w=320, revokes blob:, zero forced files reload", async () => {
  const sentPayloads = [];
  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
    onSend: async payload => { sentPayloads.push(payload); },
  });

  const form = h.document.querySelector(".composer");
  const c = h.ctx.comp("conv-p1-line1");
  c.text = "Please inspect this diagram";

  const previewBlob = new Blob(["quick-preview"], { type: "image/webp" });
  h.dispatchMessage({
    previewReady: {
      saveId: "save-test-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      blob: previewBlob,
      mtime: 1700000000000,
    },
    leave: "/projects.html#p1",
    left: true,
    requestId: "",
  });

  // Immediate 1-frame blob: preview in .cmp-file-pic img
  const imgBefore = form.querySelector(".cmp-file-pic img");
  assert.ok(imgBefore, ".cmp-file-pic img rendered immediately on previewReady");
  const blobUrl = imgBefore.getAttribute("src");
  assert.match(blobUrl, /^blob:/, "optimistic preview uses blob: ObjectURL");
  assert.equal(imgBefore.classList.contains("is-loaded"), true, "blob preview marks img .is-loaded");

  // Trigger Send while background save is still in flight -> must be fenced!
  const sendPromise = h.ctx.sendComposer(form);
  await new Promise(r => setTimeout(r, 15));
  assert.equal(sentPayloads.length, 0, "Send is fenced while background Canvas save is in flight");

  // Now emit saveFinished -> swaps to server &v=<pictureMtime>&w=320, revokes blob: URL, unblocks Send!
  h.dispatchMessage({
    saveFinished: {
      saveId: "save-test-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      pictureMtime: 1700000555000,
      pictureSize: 98765,
      base: "rev-2",
    },
  });

  await sendPromise;
  await new Promise(r => setTimeout(r, 10));

  assert.equal(sentPayloads.length, 1, "Send proceeds once saveFinished resolves");
  assert.equal(h.revokedUrls.includes(blobUrl), true, "old blob: URL is revoked cleanly on swap");
  assert.equal(h.storage.has("penecho-lines-drawing"), false, "DRAWING_KEY cleared on saveFinished");

  // Verify the swapped chip URL before send cleared it (test fresh preview->reconcile without sending)
  h.storage.set("penecho-lines-drawing", JSON.stringify({
    project: "p1",
    comp: "conv-p1-line1",
    source: "files/_incoming/drawing-2.penecho.json",
    picture: "files/_incoming/drawing-2.png",
    before: 0,
    file: "",
  }));
  h.dispatchMessage({
    previewReady: {
      saveId: "save-test-2",
      project: "p1",
      source: "files/_incoming/drawing-2.penecho.json",
      picture: "files/_incoming/drawing-2.png",
      blob: new Blob(["p2"], { type: "image/webp" }),
      mtime: 1700000001000,
    },
    left: true,
    requestId: "",
  });
  h.dispatchMessage({
    saveFinished: {
      saveId: "save-test-2",
      project: "p1",
      source: "files/_incoming/drawing-2.penecho.json",
      picture: "files/_incoming/drawing-2.png",
      pictureMtime: 1700000777000,
      pictureSize: 12345,
      base: "rev-3",
    },
  });
  const imgAfter = form.querySelector(".cmp-file-pic img");
  assert.ok(imgAfter, "chip img stays rendered after reconcile");
  assert.match(imgAfter.getAttribute("src"), /&v=1700000777000&w=320$/, "chip img swaps to &v=<pictureMtime>&w=320");
  const chip = h.ctx.comp("conv-p1-line1").files.find(f => f.source === "files/_incoming/drawing-2.penecho.json");
  assert.equal(chip.size, 12345);
  assert.equal(chip.url.includes("&w=320"), false, "full f.url omits &w=320 for lightbox");
  assert.match(chip.url, /&v=1700000777000$/);

  // Zero loadState(..., { force: true, needs: { parts: ['files'] } }) calls!
  const forcedFilesReloads = h.loadStateCalls.filter(call => call.opts?.force && call.opts?.needs?.parts?.includes("files"));
  assert.equal(forcedFilesReloads.length, 0, "zero forced parts:['files'] loadState reloads");
});

test("4. simulated POST /canvas failure surfaces error feedback, unblocks save fence cleanly, and keeps draft intact without sending", async () => {
  const sentPayloads = [];
  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
    onSend: async payload => { sentPayloads.push(payload); },
  });

  const form = h.document.querySelector(".composer");
  const c = h.ctx.comp("conv-p1-line1");
  c.text = "Keep my draft text safe";

  h.dispatchMessage({
    previewReady: {
      saveId: "save-fail-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      blob: new Blob(["fail-preview"], { type: "image/webp" }),
      mtime: 1700000000000,
    },
    leave: "/projects.html#p1",
    left: true,
    requestId: "",
  });

  // User hits Send while background save is in flight
  const sendPromise = h.ctx.sendComposer(form);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(sentPayloads.length, 0);

  // Background POST /canvas fails
  h.dispatchMessage({
    saveFailed: {
      saveId: "save-fail-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      error: "Disk full while saving Canvas.",
      copy: null,
    },
  });

  await sendPromise;
  assert.equal(sentPayloads.length, 0, "failed save must never send a broken attachment");
  assert.equal(h.toasts.some(m => /Disk full/.test(m)), true, "failure surfaces error toast");
  assert.equal(c.text, "Keep my draft text safe", "draft text remains intact");
  assert.equal(c.files.length, 1, "drawing chip remains intact for recovery");

  // Subsequent awaitSave resolves cleanly with failed:true (does not hang)
  const res = await h.ctx.PenEchoCanvasShell.awaitSave("p1", "files/_incoming/drawing-1.penecho.json");
  assert.equal(res.failed, true);
});

test("5. boxFile uses &w=320 for PNG/JPEG file URLs (skipping blob:, data:, .svg) while previewBoxImage opens full-res f.url", () => {
  const h = makeShellAndComposerHarness();
  const form = h.document.querySelector(".composer");
  const c = h.ctx.comp("conv-p1-line1");

  const pngUrl = "/api/lines/projects/p1/file?path=files%2Fphoto.png&v=100";
  const jpgUrl = "/api/lines/projects/p1/file?path=files%2Fphoto.jpg&v=200";
  const svgUrl = "/api/lines/projects/p1/file?path=files%2Ficon.svg&v=300";
  const dataUrl = "data:image/png;base64,AAAA";
  const blobUrl = "blob:http://127.0.0.1/local-1";

  c.files = [
    { id: "f-png", name: "photo.png", type: "image/png", path: "files/photo.png", url: pngUrl },
    { id: "f-jpg", name: "photo.jpg", type: "image/jpeg", path: "files/photo.jpg", url: jpgUrl },
    { id: "f-svg", name: "icon.svg", type: "image/svg+xml", path: "files/icon.svg", url: svgUrl },
    { id: "f-data", name: "inline.png", type: "image/png", url: dataUrl },
    { id: "f-blob", name: "local.png", type: "image/png", url: blobUrl },
  ];

  h.ctx.syncComposer(form);

  const srcOf = id => form.querySelector(`.cmp-file-pic[data-file="${id}"] img`)?.getAttribute("src");
  assert.equal(srcOf("f-png"), `${pngUrl}&w=320`, "PNG chip thumbnail appends &w=320");
  assert.equal(srcOf("f-jpg"), `${jpgUrl}&w=320`, "JPEG chip thumbnail appends &w=320");
  assert.equal(srcOf("f-svg"), svgUrl, "SVG URL is not resized with &w=320");
  assert.equal(srcOf("f-data"), dataUrl, "data: URL is unchanged");
  assert.equal(srcOf("f-blob"), blobUrl, "blob: URL is unchanged");

  // previewBoxImage opens full-resolution f.url (without &w=320) in openLightbox
  const pngBtn = form.querySelector('.cmp-file-pic[data-file="f-png"]');
  h.ctx.previewBoxImage(pngBtn);
  assert.equal(h.lightboxCalls.length, 1);
  assert.equal(h.lightboxCalls[0].item.url, pngUrl, "lightbox opens full-resolution f.url without &w=320");
});

function makeProjectLinesBridgeHarness({
  inShell = true,
  finalize = null,
  renderExport = null,
  onPost = null,
} = {}) {
  const parentMessages = [];
  const statusMessages = [];
  const postBodies = [];
  const tiles = new Map([["0,0", { id: "0,0" }]]);
  const state = {
    language: "en",
    theme: "light",
    userRevision: 2,
    scale: 1,
    panX: 0,
    panY: 0,
    navigationLocked: false,
    widgets: [],
    textBoxes: [],
    textEditors: new Map([["ed-1", { id: "ed-1", text: "Unsaved draft text" }]]),
    images: [],
    animations: [],
    preservedSnapshotAnimations: [],
    currentSnapshotManifestExtensions: {},
    currentSnapshotPreservedAssets: [],
    drawing: false,
    paint: { paper: "#ffffff" },
  };
  const ctx = vm.createContext({
    window: null,
    parent: { postMessage: msg => parentMessages.push(msg) },
    location: {
      origin: "http://127.0.0.1",
      href: `http://127.0.0.1/index.html?${inShell ? "shell=1&" : ""}linesProject=p1&linesCanvas=files%2F_incoming%2Fdrawing-1.penecho.json&linesDraft=1&linesBack=p1`,
      search: `?${inShell ? "shell=1&" : ""}linesProject=p1&linesCanvas=files%2F_incoming%2Fdrawing-1.penecho.json&linesDraft=1&linesBack=p1`,
      pathname: "/index.html",
      hash: "",
      assign() {},
      reload() {},
    },
    history: { replaceState() {}, go() {} },
    document: {
      readyState: "complete",
      body: { classList: { add() {}, toggle() {} }, append() {} },
      documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, style: { setProperty() {} } },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      createElement: () => ({ width: 320, height: 213, getContext: () => ({ drawImage() {}, fillRect() {} }), setAttribute() {}, addEventListener() {}, append() {} }),
      hidden: false,
    },
    addEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    URL,
    URLSearchParams,
    Blob,
    Map,
    Set,
    Promise,
    Error,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Symbol,
    AbortController,
    AbortSignal,
    performance: { now: () => Date.now(), mark() {} },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    queueMicrotask,
    requestAnimationFrame: fn => { fn(0); return 1; },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    FileReader: class {
      readAsDataURL() {
        queueMicrotask(() => {
          this.result = "data:image/png;base64,AA==";
          this.onload?.();
        });
      }
    },
    SERVER_DEFAULT_PROJECT_ID: "default",
    TILE: 512,
    SIZE: 32768,
    state,
    tiles,
    canvasDocuments: { activeId: "doc-1", epoch: 1, records: new Map([["doc-1", { id: "doc-1", stored: { item: { id: "s1" }, tileEntries: [] } }]]) },
    canvasDocumentsDraft: { ready: true, savedKey: "doc-1:1:0", commitVersion: 0 },
    canvasDocumentsDraftKey: () => `doc-1:${state.userRevision}:0`,
    canvasDocumentsDraftBusy: () => false,
    canvasDocumentsCurrent: () => ({ id: "doc-1", stored: { item: { id: "s1" }, tileEntries: [] } }),
    canvasDocumentsFlushDraft: async () => {},
    canvasDocumentsSettleDraft: async () => {},
    canvasDocumentsClose: async () => {},
    canvasDocumentsTileEntries: async () => [{ k: "0,0", blob: new Blob(["tile"], { type: "image/png" }) }],
    finalizeCanvasForSnapshot: finalize || (async () => {}),
    snapshotPreview: (w, h) => ({ width: w, height: h }),
    snapshotPreviewBlob: async () => new Blob(["thumb"], { type: "image/webp" }),
    canvasBlob: async (canvas, mime = "image/png") => new Blob([`img:${canvas?.width || 0}x${canvas?.height || 0}`], { type: mime }),
    dataUrlBlob: () => new Blob(["1px"], { type: "image/png" }),
    prepareVisibleWidgetSnapshots: async () => {},
    renderExportCanvas: renderExport || (async () => ({ width: 800, height: 600 })),
    serializedAnimations: () => [],
    serializedWidgets: () => [],
    storedTextBoxes: () => [],
    storedImages: () => [],
    snapshotCanvasObjectExtensions: () => ({}),
    snapshotExtensionObject: v => ({ ...(v || {}) }),
    snapshotPreservedAssets: v => [...(v || [])],
    serverSnapshotPayload: async (item, entries) => ({ item, tileCount: entries.length }),
    currentCanvasDisplayName: () => "Drawing",
    selectionAIBusy: () => false,
    canvasFitViewportSize: () => ({ width: 1200, height: 800 }),
    setStatus: msg => { statusMessages.push(msg); },
    t: k => k,
    console: { warn() {}, error() {}, log() {} },
    fetch: async (url, init) => {
      if (init?.method === "POST") {
        const parsed = JSON.parse(init.body || "{}");
        postBodies.push(parsed);
        if (onPost) return onPost(parsed, url, init);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            picture: "files/_incoming/drawing-1.png",
            pictureMtime: 1700000123456,
            pictureSize: 43210,
            base: "rev-2",
            sha: "sha-2",
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ exists: false }) };
    },
  });
  ctx.window = ctx;
  if (inShell) ctx.window.projectLinesInShell = true;
  else ctx.parent = ctx;

  const bridgeSrc = readApp("project-lines-bridge.js");
  const cut = bridgeSrc.indexOf("  // Editing a picture needs the initialized editor");
  vm.runInContext(
    `${bridgeSrc.slice(0, cut)}\nglobalThis.__bridgeApi = { get run() { return projectLinesRun; }, projectLinesLeave, projectLinesLeaveInShell, projectLinesSave, projectLinesBundle };`,
    ctx,
    { filename: "project-lines-bridge.js" },
  );
  ctx.__bridgeApi.run.ready = true;
  ctx.__bridgeApi.run.documentId = "doc-1";
  ctx.__bridgeApi.run.savedKey = "doc-1:1:0";
  ctx.__bridgeApi.run.pictureKey = "doc-1:1:0";
  return {
    ctx,
    state,
    tiles,
    run: ctx.__bridgeApi.run,
    parentMessages,
    statusMessages,
    postBodies,
    leave: (...args) => ctx.__bridgeApi.projectLinesLeave(...args),
    leaveInShell: (...args) => ctx.__bridgeApi.projectLinesLeaveInShell(...args),
    save: (...args) => ctx.__bridgeApi.projectLinesSave(...args),
  };
}

test("6. [P0 #1] #canvasStage stays laid out with .is-warming during background save, hides only after saveFinished/saveFailed, and re-opening clears .is-warming", async () => {
  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
  });

  // (a) Background save settles with saveFinished
  h.dispatchMessage({
    previewReady: {
      saveId: "save-p0-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      blob: new Blob(["preview"], { type: "image/webp" }),
      mtime: 1700000000000,
    },
    leave: "/projects.html#p1",
    left: true,
    requestId: "",
  });

  assert.equal(h.ctx.PenEchoCanvasShell.active, false, "shell reports inactive immediately");
  assert.equal(h.document.body.classList.contains("canvas-open"), false, "body.canvas-open removed immediately so composer shows in 1 frame");
  assert.equal(h.stage.hidden, false, "#canvasStage stays laid out (hidden === false) for Widget capture");
  assert.equal(h.stage.classList.contains("is-warming"), true, "#canvasStage uses .is-warming offscreen layout");
  assert.equal(h.stage.hasAttribute("inert"), true, "#canvasStage is inert while saving offscreen");

  h.dispatchMessage({
    saveFinished: {
      saveId: "save-p0-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      pictureMtime: 1700000100000,
      pictureSize: 1234,
    },
  });
  assert.equal(h.stage.hidden, true, "#canvasStage hides after saveFinished");
  assert.equal(h.stage.classList.contains("is-warming"), false, ".is-warming cleared after saveFinished");
  assert.equal(h.stage.hasAttribute("inert"), false, "inert removed after saveFinished");

  // (b) Background save settles with saveFailed
  await h.ctx.PenEchoCanvasShell.open({ project: "p1", source: "files/_incoming/drawing-2.penecho.json", draft: true, back: "p1" }, { pushHistory: false });
  h.dispatchMessage({ ready: true, project: "p1", canvas: "files/_incoming/drawing-2.penecho.json" });
  h.dispatchMessage({
    previewReady: {
      saveId: "save-p0-2",
      project: "p1",
      source: "files/_incoming/drawing-2.penecho.json",
      picture: "files/_incoming/drawing-2.png",
      blob: new Blob(["preview2"], { type: "image/webp" }),
      mtime: 1700000001000,
    },
    leave: "/projects.html#p1",
    left: true,
    requestId: "",
  });
  assert.equal(h.stage.hidden, false);
  assert.equal(h.stage.classList.contains("is-warming"), true);

  h.dispatchMessage({
    saveFailed: {
      saveId: "save-p0-2",
      project: "p1",
      source: "files/_incoming/drawing-2.penecho.json",
      picture: "files/_incoming/drawing-2.png",
      error: "Save failed",
    },
  });
  assert.equal(h.stage.hidden, true, "#canvasStage hides after saveFailed");
  assert.equal(h.stage.classList.contains("is-warming"), false, ".is-warming cleared after saveFailed");

  // (c) Re-opening a Canvas while a background save is in flight removes .is-warming and stays open when the earlier save finishes
  await h.ctx.PenEchoCanvasShell.open({ project: "p1", source: "files/_incoming/drawing-3.penecho.json", draft: true, back: "p1" }, { pushHistory: false });
  h.dispatchMessage({ ready: true, project: "p1", canvas: "files/_incoming/drawing-3.penecho.json" });
  h.dispatchMessage({
    previewReady: {
      saveId: "save-p0-3",
      project: "p1",
      source: "files/_incoming/drawing-3.penecho.json",
      picture: "files/_incoming/drawing-3.png",
      blob: new Blob(["preview3"], { type: "image/webp" }),
      mtime: 1700000002000,
    },
    leave: "/projects.html#p1",
    left: true,
    requestId: "",
  });
  assert.equal(h.stage.classList.contains("is-warming"), true);

  // Re-open Canvas while save-p0-3 is still in flight
  await h.ctx.PenEchoCanvasShell.open({ project: "p1", source: "files/_incoming/drawing-4.penecho.json", draft: true, back: "p1" }, { pushHistory: false });
  assert.equal(h.ctx.PenEchoCanvasShell.active, true);
  assert.equal(h.stage.hidden, false, "re-opened Canvas is visible");
  assert.equal(h.stage.classList.contains("is-warming"), false, "re-opening removes .is-warming");
  assert.equal(h.stage.hasAttribute("inert"), false, "re-opening removes inert");
  assert.equal(h.document.body.classList.contains("canvas-open"), true);

  // Earlier background save finishes while new Canvas is active -> MUST NOT hide active Canvas!
  h.dispatchMessage({
    saveFinished: {
      saveId: "save-p0-3",
      project: "p1",
      source: "files/_incoming/drawing-3.penecho.json",
      picture: "files/_incoming/drawing-3.png",
      pictureMtime: 1700000200000,
      pictureSize: 2048,
    },
  });
  assert.equal(h.ctx.PenEchoCanvasShell.active, true, "active Canvas remains open");
  assert.equal(h.stage.hidden, false, "settling an earlier save must not hide an active Canvas");
});

test("7. [P0 #2] finalizeCanvasForSnapshot error keeps Canvas open, preserves editor draft, emits no previewReady/left:true, and surfaces error", async () => {
  const b = makeProjectLinesBridgeHarness({
    finalize: async () => {
      throw new Error("Could not commit active text box");
    },
  });

  await assert.rejects(
    () => b.leave("/projects.html#p1"),
    /Could not commit active text box/,
    "leave rejects when finalizeCanvasForSnapshot throws",
  );

  assert.equal(b.run.ready, true, "Canvas remains active/open");
  assert.equal(b.run.leaving, false, "Canvas is not marked leaving");
  assert.equal(b.state.textEditors.get("ed-1")?.text, "Unsaved draft text", "active text editor draft is preserved");
  assert.equal(b.parentMessages.some(m => m.previewReady), false, "no previewReady emitted");
  assert.equal(b.parentMessages.some(m => m.left === true), false, "no left:true emitted");
  assert.equal(b.parentMessages.some(m => typeof m.leave === "string"), false, "no leave navigation emitted");
  assert.equal(b.postBodies.length, 0, "no POST /canvas sent");
  assert.equal(b.statusMessages.some(m => /Could not commit active text box/.test(m)), true, "error surfaced to user via setStatus");
  const stayedMsg = b.parentMessages.find(m => m.stayed === true);
  assert.ok(stayedMsg, "stayed:true reported to shell");
  assert.match(stayedMsg.error, /Could not commit active text box/);
});

test("8. [P1 #11] awaitSave timeout returns { failed:true, timedOut:true } and retains pending save for a second Send click until saveFinished arrives", async () => {
  const scheduled = [];
  let timerId = 0;
  const fakeSetTimeout = (fn, ms) => {
    const rec = { id: ++timerId, fn, ms, cleared: false };
    scheduled.push(rec);
    return rec.id;
  };
  const fakeClearTimeout = id => {
    const rec = scheduled.find(t => t.id === id);
    if (rec) rec.cleared = true;
  };

  const sentPayloads = [];
  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
    onSend: async payload => { sentPayloads.push(payload); },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
  });

  const form = h.document.querySelector(".composer");
  const c = h.ctx.comp("conv-p1-line1");
  c.text = "Send after slow save";

  h.dispatchMessage({
    previewReady: {
      saveId: "save-slow-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      blob: new Blob(["slow-preview"], { type: "image/webp" }),
      mtime: 1700000000000,
    },
    leave: "/projects.html#p1",
    left: true,
    requestId: "",
  });

  // First Send click + direct awaitSave check
  const directWait = h.ctx.PenEchoCanvasShell.awaitSave("p1", "files/_incoming/drawing-1.penecho.json");
  const firstSend = h.ctx.sendComposer(form);

  // Fire all 30s awaitSave timers!
  const timeoutTimers = scheduled.filter(t => t.ms === 30000 && !t.cleared);
  assert.ok(timeoutTimers.length >= 2, "30s safety timers registered on awaitSave calls");
  for (const t of timeoutTimers) t.fn();

  const directRes = await directWait;
  await firstSend;
  assert.equal(directRes.failed, true);
  assert.equal(directRes.timedOut, true);
  assert.match(directRes.error, /still in progress/i);
  assert.equal(sentPayloads.length, 0, "first Send aborts safely on timeout without sending unconfirmed attachment");
  assert.equal(h.toasts.some(m => /still in progress/i.test(m)), true, "timeout toast surfaced");
  assert.equal(c.text, "Send after slow save", "draft text preserved after timeout");
  assert.equal(c.files.length, 1, "drawing chip preserved after timeout");
  assert.equal(h.stage.classList.contains("is-warming"), true, "stage stays .is-warming while save is still unresolved");

  // Second Send click STILL waits on the retained pending save (does NOT bypass fence!)
  const secondSend = h.ctx.sendComposer(form);
  await new Promise(r => setTimeout(r, 15));
  assert.equal(sentPayloads.length, 0, "second Send click is STILL fenced on the unresolved pending save");

  // Now real saveFinished arrives -> second Send unblocks and succeeds!
  h.dispatchMessage({
    saveFinished: {
      saveId: "save-slow-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      pictureMtime: 1700000999000,
      pictureSize: 7777,
    },
  });
  await secondSend;
  await new Promise(r => setTimeout(r, 10));
  assert.equal(sentPayloads.length, 1, "second Send proceeds once real saveFinished arrives");
  assert.equal(h.stage.hidden, true, "stage hides after real saveFinished");
});

test("9. [P1 #13] autosave-before-Done passes savedPicture metadata and retains chip in >600-file light-state project; HEAD 404/405 falls back to GET", async () => {
  // (a) Autosave completes before Done in bridge -> leave emits left:true + savedPicture (zero extra POST /canvas)
  const b = makeProjectLinesBridgeHarness({
    onPost: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        picture: "files/_incoming/drawing-1.png",
        pictureMtime: 1700000888000,
        pictureSize: 65432,
        base: "rev-auto",
        sha: "sha-auto",
      }),
    }),
  });

  // Simulate autosave finishing with picture:true before Done
  await b.save({ picture: true, quiet: true });
  assert.equal(b.postBodies.length, 1, "autosave performed 1 POST /canvas");
  b.parentMessages.length = 0;

  // User clicks Done when behind.file & behind.picture are both false
  await b.leave("/projects.html#p1");
  assert.equal(b.postBodies.length, 1, "Done does not issue a redundant POST /canvas after autosave");
  assert.equal(b.parentMessages.some(m => m.previewReady), false, "no previewReady needed when autosave already finished");
  const leaveMsg = b.parentMessages.find(m => m.left === true);
  assert.ok(leaveMsg?.savedPicture, "leave message includes savedPicture metadata");
  assert.deepEqual({ ...leaveMsg.savedPicture }, {
    project: "p1",
    source: "files/_incoming/drawing-1.penecho.json",
    picture: "files/_incoming/drawing-1.png",
    pictureMtime: 1700000888000,
    pictureSize: 65432,
  });

  // Deliver leaveMsg to shell + composer in a >600-file light-state project (p.files is empty, listsFiles === false)
  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
  });
  assert.equal(h.S.data.p1.files.length, 0, "light-state project has empty p.files");

  h.dispatchMessage(leaveMsg);
  const chip = h.ctx.comp("conv-p1-line1").files.find(f => f.source === "files/_incoming/drawing-1.penecho.json");
  assert.ok(chip, "newly drawn chip is attached to composer despite empty p.files");
  assert.equal(chip.path, "files/_incoming/drawing-1.png");
  assert.equal(chip.size, 65432);
  assert.match(chip.url, /&v=1700000888000$/);
  const img = h.document.querySelector(".composer .cmp-file-pic img");
  assert.ok(img, "chip thumbnail rendered in DOM");
  assert.match(img.getAttribute("src"), /&v=1700000888000&w=320$/);
  assert.equal(h.loadStateCalls.length, 0, "zero loadState calls needed when savedPicture handoff succeeds");

  // (b) Standalone reconcileDrawing fallback: when HEAD /file returns 404/405 (older server), gracefully fall back to GET
  const fetchCalls = [];
  const hFallback = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-legacy.penecho.json",
      picture: "files/_incoming/drawing-legacy.png",
      before: 0,
      file: "",
    },
    fetch: async (url, init) => {
      fetchCalls.push({ url, method: init?.method || "GET" });
      if (init?.method === "HEAD") {
        return { ok: false, status: 405, headers: { get: () => null } };
      }
      return {
        ok: true,
        status: 200,
        headers: {
          get: name => {
            const k = name.toLowerCase();
            if (k === "last-modified") return new Date(1700000500000).toUTCString();
            if (k === "content-length") return "32100";
            return null;
          },
        },
        body: { cancel() {} },
      };
    },
  });
  // Close shell first so canvasShellOpen() is false (standalone reload path)
  await hFallback.ctx.PenEchoCanvasShell.close({ skipSave: true, refresh: false });
  await hFallback.ctx.reconcileDrawing(hFallback.S.data.p1);
  assert.deepEqual(fetchCalls.map(c => c.method), ["HEAD", "GET"], "HEAD 405 falls back to targeted GET probe");
  const legacyChip = hFallback.ctx.comp("conv-p1-line1").files.find(f => f.source === "files/_incoming/drawing-legacy.penecho.json");
  assert.ok(legacyChip, "drawing chip retained via GET fallback instead of silently dropped");
  assert.equal(legacyChip.size, 32100);
});

test("10. [P1 #14] full-picture capture failure (png:null) emits saveFailed instead of saveFinished and keeps Send blocked", async () => {
  const b = makeProjectLinesBridgeHarness({
    renderExport: async () => {
      throw new Error("Widget capture failed");
    },
  });

  await b.leave("/projects.html#p1");
  const previewMsg = b.parentMessages.find(m => m.previewReady);
  assert.ok(previewMsg, "previewReady still emitted immediately");

  for (let i = 0; i < 30 && !b.parentMessages.some(m => m.saveFailed || m.saveFinished); i++) {
    await new Promise(r => setTimeout(r, 5));
  }

  assert.equal(b.parentMessages.some(m => m.saveFinished), false, "must NOT emit saveFinished when png capture fails");
  const failedMsg = b.parentMessages.find(m => m.saveFailed);
  assert.ok(failedMsg, "emits saveFailed when full-picture capture fails");
  assert.equal(failedMsg.saveFailed.saveId, previewMsg.previewReady.saveId);
  assert.match(failedMsg.saveFailed.error, /picture|saved/i);

  // Feed previewReady -> saveFailed into shell + composer and verify Send stays blocked while draft stays recoverable
  const sentPayloads = [];
  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
    onSend: async payload => { sentPayloads.push(payload); },
  });
  const form = h.document.querySelector(".composer");
  const c = h.ctx.comp("conv-p1-line1");
  c.text = "Do not send broken PNG";

  h.dispatchMessage(previewMsg);
  const sendP = h.ctx.sendComposer(form);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(sentPayloads.length, 0);

  h.dispatchMessage(failedMsg);
  await sendP;
  assert.equal(sentPayloads.length, 0, "Send stays blocked when png capture failed");
  assert.equal(c.text, "Do not send broken PNG", "draft text stays recoverable");
  assert.equal(c.files.length, 1, "drawing chip stays recoverable");
  assert.equal(c.files[0].saveFailed, true);

  // Also verify null renderExportCanvas (png:null without throw) emits saveFailed instead of saveFinished
  const bNull = makeProjectLinesBridgeHarness({
    renderExport: async () => null,
  });
  await bNull.leave("/projects.html#p1");
  for (let i = 0; i < 30 && !bNull.parentMessages.some(m => m.saveFailed || m.saveFinished); i++) {
    await new Promise(r => setTimeout(r, 5));
  }
  assert.equal(bNull.parentMessages.some(m => m.saveFinished), false, "null export must NOT emit saveFinished");
  assert.equal(bNull.parentMessages.some(m => m.saveFailed), true, "null export emits saveFailed");
});

test("11. [P1 #15] moving a chip out via takeBox before saveFinished/saveFailed still revokes the tracked blob: ObjectURL", () => {
  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      before: 0,
      file: "",
    },
  });

  // (a) Chip leaves S.comp via takeBox() before saveFinished arrives
  h.dispatchMessage({
    previewReady: {
      saveId: "save-leak-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      blob: new Blob(["preview-leak-1"], { type: "image/webp" }),
      mtime: 1700000000000,
    },
    leave: "/projects.html#p1",
    left: true,
    requestId: "",
  });

  const c = h.ctx.comp("conv-p1-line1");
  assert.equal(c.files.length, 1);
  const blobUrl1 = c.files[0].previewBlobUrl;
  assert.match(blobUrl1, /^blob:/);

  // Move chip out of S.comp (as Orchestrator Start / saveToTopic does via takeBox)
  const took = h.ctx.takeBox("conv-p1-line1");
  assert.equal(took.files.length, 1);
  assert.equal(c.files.length, 0, "chip is no longer in S.comp");
  assert.equal(h.revokedUrls.includes(blobUrl1), false, "blob URL still live until save completes");

  // saveFinished arrives AFTER chip left S.comp -> MUST still revoke blobUrl1 and NOT re-add duplicate chip!
  h.dispatchMessage({
    saveFinished: {
      saveId: "save-leak-1",
      project: "p1",
      source: "files/_incoming/drawing-1.penecho.json",
      picture: "files/_incoming/drawing-1.png",
      pictureMtime: 1700000333000,
      pictureSize: 4096,
    },
  });
  assert.equal(h.revokedUrls.includes(blobUrl1), true, "tracked preview ObjectURL is revoked on saveFinished even after takeBox");
  assert.equal(c.files.length, 0, "reconcileSavedDrawing does not re-add chip that was already taken");
  assert.equal(h.ctx.PREVIEW_BLOB_URLS.size, 0, "tracking Map is completely cleaned up");

  // (b) Chip leaves S.comp via takeBox() before saveFailed arrives -> still revokes!
  h.storage.set("penecho-lines-drawing", JSON.stringify({
    project: "p1",
    comp: "conv-p1-line1",
    source: "files/_incoming/drawing-2.penecho.json",
    picture: "files/_incoming/drawing-2.png",
    before: 0,
    file: "",
  }));
  h.dispatchMessage({
    previewReady: {
      saveId: "save-leak-2",
      project: "p1",
      source: "files/_incoming/drawing-2.penecho.json",
      picture: "files/_incoming/drawing-2.png",
      blob: new Blob(["preview-leak-2"], { type: "image/webp" }),
      mtime: 1700000001000,
    },
    left: true,
    requestId: "",
  });
  const blobUrl2 = h.ctx.comp("conv-p1-line1").files[0].previewBlobUrl;
  h.ctx.takeBox("conv-p1-line1");
  h.dispatchMessage({
    saveFailed: {
      saveId: "save-leak-2",
      project: "p1",
      source: "files/_incoming/drawing-2.penecho.json",
      picture: "files/_incoming/drawing-2.png",
      error: "Write failed",
    },
  });
  assert.equal(h.revokedUrls.includes(blobUrl2), true, "tracked preview ObjectURL is revoked on saveFailed even after takeBox");
  assert.equal(h.ctx.PREVIEW_BLOB_URLS.size, 0, "tracking Map is empty after saveFailed");
});

test("12. reconcileSavedDrawing preloads &w=320 in background and swaps img src in place without blinking", async () => {
  const preloadedImages = [];
  class FakeImage {
    constructor() {
      this._src = "";
      this.onload = null;
      this.onerror = null;
      preloadedImages.push(this);
    }
    set src(val) { this._src = val; }
    get src() { return this._src; }
    decode() { return Promise.resolve(); }
  }

  const h = makeShellAndComposerHarness({
    pending: {
      project: "p1",
      comp: "conv-p1-line1",
      source: "files/_incoming/drawing-bg.penecho.json",
      picture: "files/_incoming/drawing-bg.png",
      before: 0,
      file: "",
    },
    Image: FakeImage,
  });

  const form = h.document.querySelector(".composer");
  form.dataset.preview = "1";
  const pathHost = h.document.createElement("div");
  pathHost.id = "path-conv-p1-line1";
  form.append(pathHost);
  h.dispatchMessage({
    previewReady: {
      saveId: "save-bg-1",
      project: "p1",
      source: "files/_incoming/drawing-bg.penecho.json",
      picture: "files/_incoming/drawing-bg.png",
      blob: new Blob(["stroke-preview"], { type: "image/png" }),
      mtime: 1700000100000,
    },
    left: true,
    requestId: "",
  });

  const imgBefore = form.querySelector(".cmp-file-pic img");
  assert.ok(imgBefore, "previewReady renders thumbnail immediately");
  const blobUrl = imgBefore.getAttribute("src");
  assert.match(blobUrl, /^blob:/);
  assert.equal(imgBefore.classList.contains("is-loaded"), true);

  // saveFinished arrives: metadata & full URL update immediately, but visible thumb stays on blob: while &w=320 preloads
  h.dispatchMessage({
    saveFinished: {
      saveId: "save-bg-1",
      project: "p1",
      source: "files/_incoming/drawing-bg.penecho.json",
      picture: "files/_incoming/drawing-bg.png",
      pictureMtime: 1700000999000,
      pictureSize: 22222,
    },
  });

  const chip = h.ctx.comp("conv-p1-line1").files[0];
  assert.equal(chip.savingSource, undefined, "savingSource cleared immediately so Send is unblocked");
  assert.match(chip.url, /&v=1700000999000$/, "full-res f.url updated immediately for lightbox");
  assert.equal(form.querySelector(".cmp-file-pic img"), imgBefore, "same img DOM node stays mounted on saveFinished");
  assert.equal(imgBefore.getAttribute("src"), blobUrl, "visible img stays on blob: while server thumb preloads in background");
  assert.equal(imgBefore.classList.contains("is-loaded"), true, "visible img never loses .is-loaded");
  assert.equal(h.revokedUrls.includes(blobUrl), false, "blob: URL stays live until background preload completes");
  assert.equal(preloadedImages.length, 1, "background Image preload started for &w=320 thumbnail");
  assert.match(preloadedImages[0].src, /&v=1700000999000&w=320$/);

  // Background preload completes -> swaps img src in place without replacing the DOM node or dropping .is-loaded, then revokes blob:
  preloadedImages[0].onload();
  await new Promise(r => setTimeout(r, 10));

  const imgAfter = form.querySelector(".cmp-file-pic img");
  assert.equal(imgAfter, imgBefore, "in-place src swap keeps exact same <img> element mounted (no blink)");
  assert.match(imgAfter.getAttribute("src"), /&v=1700000999000&w=320$/);
  assert.equal(imgAfter.classList.contains("is-loaded"), true, "img stays .is-loaded after in-place swap");
  assert.equal(chip.previewBlobUrl, undefined, "previewBlobUrl cleared after swap");
  assert.equal(h.revokedUrls.includes(blobUrl), true, "old blob: URL is revoked after background preload swap");

  // Also verify no leak if chip leaves S.comp via takeBox before background preload finishes
  h.storage.set("penecho-lines-drawing", JSON.stringify({
    project: "p1",
    comp: "conv-p1-line1",
    source: "files/_incoming/drawing-bg-2.penecho.json",
    picture: "files/_incoming/drawing-bg-2.png",
    before: 0,
    file: "",
  }));
  h.dispatchMessage({
    previewReady: {
      saveId: "save-bg-2",
      project: "p1",
      source: "files/_incoming/drawing-bg-2.penecho.json",
      picture: "files/_incoming/drawing-bg-2.png",
      blob: new Blob(["stroke-preview-2"], { type: "image/png" }),
      mtime: 1700000200000,
    },
    left: true,
    requestId: "",
  });
  const blobUrl2 = h.ctx.comp("conv-p1-line1").files[1].previewBlobUrl;
  h.dispatchMessage({
    saveFinished: {
      saveId: "save-bg-2",
      project: "p1",
      source: "files/_incoming/drawing-bg-2.penecho.json",
      picture: "files/_incoming/drawing-bg-2.png",
      pictureMtime: 1700000999500,
      pictureSize: 33333,
    },
  });
  const took = h.ctx.takeBox("conv-p1-line1");
  preloadedImages[1].onload();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(h.revokedUrls.includes(blobUrl2), true, "blob: URL is revoked cleanly when preload settles after takeBox");
  assert.equal(h.ctx.PREVIEW_BLOB_URLS.size, 0, "PREVIEW_BLOB_URLS is empty after preload settles");

  // If that send fails and backInBox restores the detached attachment, it must use the server thumb URL (never the revoked blob:)
  const detachedChip = took.files.find(f => f.source === "files/_incoming/drawing-bg-2.penecho.json");
  assert.match(detachedChip.thumbUrl, /&v=1700000999500&w=320$/, "detached chip thumbUrl updated before blob revocation");
  assert.equal(detachedChip.previewBlobUrl, undefined, "detached chip previewBlobUrl cleared before blob revocation");
  h.ctx.backInBox("conv-p1-line1", took);
  const restoredImg = [...form.querySelectorAll(".cmp-file-pic img")].find(el => (el.getAttribute("src") || "").includes("drawing-bg-2.png"));
  assert.ok(restoredImg, "restored chip renders its thumbnail after backInBox");
  assert.match(restoredImg.getAttribute("src"), /&v=1700000999500&w=320$/, "restored thumbnail uses server URL instead of revoked blob:");
  assert.equal(restoredImg.classList.contains("is-loaded"), true, "restored thumbnail keeps .is-loaded");
});
