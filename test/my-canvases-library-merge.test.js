require("./helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

test("hosted My Canvases UI merges unimported Cloud Library canvases without duplicates and opens /canvas/<id>", () => {
  const hostedSrc = fs.readFileSync(path.join(ROOT, "public/lines/hosted.js"), "utf8");
  const canvasesSrc = fs.readFileSync(path.join(ROOT, "public/lines/canvases.js"), "utf8");
  const filesSrc = fs.readFileSync(path.join(ROOT, "public/lines/files.js"), "utf8");

  const navigated = [];
  const openedMenus = [];
  const openedLocal = [];

  const sandbox = {
    console,
    Date,
    Math,
    Set,
    Map,
    Array,
    Object,
    JSON,
    URL,
    URLSearchParams,
    Promise,
    Response,
    Number,
    String,
    Boolean,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => {},
    matchMedia: () => ({ addEventListener() {} }),
    addEventListener: () => {},
    CSSStyleSheet: class { replaceSync() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} },
    IntersectionObserver: class { observe() {} unobserve() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: "?hosted=my-canvases", hash: "#my-canvases/canvases", origin: "https://penecho.ai", href: "https://penecho.ai/projects.html?hosted=my-canvases#my-canvases/canvases", assign: (u) => navigated.push(u) },
    history: { replaceState() {} },
    document: {
      hidden: false,
      cookie: "",
      documentElement: { classList: { add() {}, toggle() {}, remove() {} }, dataset: {}, style: { setProperty() {} } },
      adoptedStyleSheets: [],
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    window: null,
    S: { cur: "my-canvases", projects: [{ id: "my-canvases", myCanvases: true }], data: {}, route: { view: "canvases" }, cvGroup: "" },
    ACT: {},
    ICONS: {},
    VIEWS: {},
    COMMANDS: [],
    $: () => null,
    $$: () => [],
    ic: (name) => `<svg data-ic="${name}"></svg>`,
    av: (who) => `<span data-av="${who}"></span>`,
    esc: (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    shortWhen: () => "Just now",
    allLines: () => [],
    lineById: () => null,
    fileEntry: () => null,
    assetUrl: (_p, src) => `/api/v1/line-projects/my-canvases/file?path=${encodeURIComponent(src)}`,
    fileUrl: (_p, src) => `/api/v1/line-projects/my-canvases/file?path=${encodeURIComponent(src)}`,
    canvasUrl: (_p, opts) => `/canvas/project?linesCanvas=${encodeURIComponent(opts.source)}`,
    canvasByPath: (p, pth) => (p?.pictures || []).find((c) => c.path === pth || c.source === pth),
    openCanvasPage: (url) => openedLocal.push(url),
    openMenu: (_anchor, items) => openedMenus.push(items),
    pathFor: (id) => `/projects/${id}`,
    project: () => sandbox.S.data["my-canvases"],
    render: () => {},
    toast: () => {},
  };
  sandbox.window = sandbox;
  sandbox.window.parent = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(hostedSrc, sandbox);
  vm.runInContext(canvasesSrc, sandbox);
  vm.runInContext(filesSrc, sandbox);
  const HOSTED = vm.runInContext("HOSTED", sandbox);
  const canvasGroups = vm.runInContext("canvasGroups", sandbox);

  sandbox.hostedGo = (p) => navigated.push(p);

  HOSTED.library = [
    {
      id: "already-here",
      title: "Mirrored Canvas",
      kept: "library",
      updatedAt: "2026-12-02T10:00:00.000Z",
      href: "/canvas/already-here",
      thumbnail: "/api/v1/canvases/already-here/thumbnail?revision=rev-a",
      group: "ds_code",
    },
    {
      id: "old-mcp-1",
      title: "dscode 核心架构图",
      kept: "library",
      updatedAt: "2026-12-02T11:00:00.000Z",
      href: "/canvas/old-mcp-1",
      thumbnail: "/api/v1/canvases/old-mcp-1/thumbnail?revision=rev-old",
      group: "ds_code",
    },
  ];

  const state = {
    project: { id: "my-canvases", name: "My Canvases", myCanvases: true },
    pictures: [
      {
        source: "files/mirrored/canvas.penecho.json",
        path: "files/mirrored/canvas.png",
        from: "cloud:already-here",
        title: "Mirrored Canvas",
        group: "ds_code",
        mtime: Date.parse("2026-12-02T10:00:00.000Z"),
        hasPicture: true,
        canvas: true,
      },
    ],
    files: [
      {
        path: "files/mirrored/canvas.penecho.json",
        kind: "canvas",
        by: "you",
        mtime: Date.parse("2026-12-02T10:00:00.000Z"),
        size: 1234,
      },
    ],
    lines: [],
    backlog: [],
    landed: [],
  };

  sandbox.hostedMergeLibrary(state, "my-canvases");
  sandbox.hostedMergeLibrary(state, "my-canvases");
  assert.equal(state.pictures.length, 2);

  const p = { ...state.project, pictures: state.pictures, files: state.files, artifacts: [], lines: [], backlog: [], landed: [] };
  sandbox.S.data["my-canvases"] = p;

  const items = sandbox.flItems(p);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "dscode 核心架构图");
  assert.equal(items[0].canvas.group, "ds_code");
  assert.equal(items[0].canvas.libraryHref, "/canvas/old-mcp-1");
  assert.deepEqual([...canvasGroups(p)], ["ds_code"]);

  const cardHtml = sandbox.flCardHTML(p, items[0]);
  assert.match(cardHtml, /\/api\/v1\/canvases\/old-mcp-1\/thumbnail\?revision=rev-old/);
  assert.match(cardHtml, /ds_code/);
  assert.doesNotMatch(cardHtml, /data-act="file-select"/);

  sandbox.flOpen(p, items[0]);
  assert.deepEqual(navigated, ["/canvas/old-mcp-1"]);
  sandbox.flOpen(p, items[1]);
  assert.equal(openedLocal.length, 1);

  sandbox.ACT["canvas-menu"]({ dataset: { source: "cloud:old-mcp-1", act: "canvas-menu" }, closest: () => null });
  assert.deepEqual([...openedMenus[0]].filter((m) => m.label).map((m) => m.label), ["Open", "Bring in to My Canvases", "Open Library"]);
});
