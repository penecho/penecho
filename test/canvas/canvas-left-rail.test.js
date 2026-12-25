require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "../..");

test("Canvas left vertical rail markup, styles, and popover routing are wired", () => {
  const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
  const css = require("../helpers/source.js").source("apps/web/canvas/styles/studio-shell.css");
  const coreJs = require("../helpers/source.js").source("apps/web/canvas/app/core.js");
  const bootJs = require("../helpers/source.js").source("apps/web/canvas/app/ui-bootstrap.js");
  const suggestJs = require("../helpers/source.js").source("apps/web/canvas/app/smart-suggestions.js");
  const appJs = require("../../tooling/build/web.cjs").readable("app.js");

  assert.match(html, /id="aiModelButton"[^>]*><svg class="ai-model-icon"/, "Model button has compact icon for left rail");
  assert.match(css, /body\[data-theme="studio"\]\[data-shell-dock-layout="left-rail"\] \.primary-tools > \.ai-tools-section/);
  assert.match(css, /body\[data-theme="studio"\]\[data-shell-dock-layout="left-rail"\] \.topbar \.tool-group\.primary-tools/);
  assert.match(css, /body\[data-theme="studio"\]:not\(\[data-shell-dock-layout="left-rail"\]\) \.topbar > :is\(#eraserToolMenu, #inkColorPopover\)\.toolbar-anchored-popover/);
  assert.match(coreJs, /document\.body\.dataset\.shellDockLayout === "left-rail"/);
  assert.match(bootJs, /--pe-shell-pen-size-top/);
  assert.match(suggestJs, /document\.body\.dataset\.shellDockLayout === "left-rail"/);
  // The suggestion shelf stays in the Canvas's top-right corner, under the title bar,
  // even though the AI controls now live on the left edge.
  const shelf = css.match(/\[data-shell-dock-layout="left-rail"\] #aiToolsSection > \.assist-bar\.in-ai-bar \{([^}]*)\}/);
  assert.ok(shelf, "left-rail suggestion shelf rule exists");
  assert.match(shelf[1], /position: fixed/);
  assert.match(shelf[1], /top: calc\(var\(--pe-shell-bar-h\) \+ 12px\)/);
  assert.doesNotMatch(shelf[1], /--pe-shell-ai-top/, "shelf does not follow the vertically centred rail");
  assert.match(shelf[1], /right: calc\(var\(--pe-shell-right, 0px\) \+ 12px\)/);
  assert.match(shelf[1], /left: auto/);
  assert.doesNotMatch(shelf[1], /left: calc\(100% \+ 8px\)/, "shelf is not parked beside the left rail");
  assert.doesNotMatch(css, /\[data-shell-dock-layout="left-rail"\] #aiToolsSection > \.assist-bar\.in-ai-bar :is\(\.assist-menu, \.assist-llm-info\) \{\s*right: auto;\s*left: 0;/, "shelf popovers keep their original rightward anchoring");
  assert.match(css, /\.assist-bar\.in-ai-bar \.assist-menu \{\s*transform: translateX\(var\(--assist-menu-shift, 0px\)\);/);
  assert.match(suggestJs, /if \(inAiBar\) \{ fitDockedAssistMenu\(bar\); return; \}/);
  assert.match(suggestJs, /railInset = document\.body\.dataset\.shellDockLayout === "left-rail" \? 88 : 24/);
  assert.match(appJs, /document\.body\.dataset\.shellDockLayout === "left-rail"/, "Built public/build/app.js includes left-rail popover positioning");
});

test("docked More menu shifts away from either viewport edge", () => {
  const source = require("../helpers/source.js").source("apps/web/canvas/app/smart-suggestions.js");
  const start = source.indexOf("  function fitDockedAssistMenu(bar) {");
  const end = source.indexOf("  function positionAssist() {", start);
  assert.ok(start >= 0 && end > start, "docked menu viewport fitting is defined");

  function shiftFor(rect, viewport = 701, rightInset = 0) {
    const values = new Map();
    const sandbox = {
      window: { innerWidth:viewport },
      pageLayoutScale: () => 1,
      assistDockRightInset: () => rightInset,
      pageLayoutRect: () => {
        assert.equal(values.get("--assist-menu-shift"), "0px", "measurement starts from the unshifted CSS anchor");
        return rect;
      },
      runtimeElementStyle: () => ({ setProperty:(key, value) => values.set(key, value) }),
      Math,
    };
    vm.runInNewContext(source.slice(start, end), sandbox);
    sandbox.fitDockedAssistMenu({ menu:true, element:{ querySelector:() => ({}) } });
    return Number.parseFloat(values.get("--assist-menu-shift"));
  }

  assert.equal(shiftFor({ left:502, right:766, width:264 }), -73, "right-overflowing Ask editor ends at viewport - 8px");
  assert.equal(shiftFor({ left:-20, right:244, width:264 }), 28, "left-overflowing menu starts at 8px");
  assert.equal(shiftFor({ left:100, right:364, width:264 }), 0, "a menu with room stays anchored to More");
  assert.equal(shiftFor({ left:502, right:766, width:264 }, 701, 300), -373, "the open Canvas panel narrows the viewport the menu fits into");
});

test("studio-shell layoutDock places drawing tools above the AI bar in a non-overlapping left vertical rail", () => {
  const shellJs = require("../helpers/source.js").source("apps/web/canvas/kit/studio-shell.js");
  function makeStyle() {
    const map = new Map();
    return {
      getPropertyValue: k => map.get(k) || "",
      setProperty: (k, v) => map.set(k, String(v)),
      removeProperty: k => map.delete(k),
      _map: map,
    };
  }
  function makeEl(id, rect, extra = {}) {
    const classes = new Set();
    return {
      id,
      dataset: {},
      className: "",
      hidden: false,
      offsetWidth: rect.width,
      offsetHeight: rect.height,
      scrollHeight: extra.scrollHeight ?? rect.height,
      parentElement: null,
      style: makeStyle(),
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        contains: c => classes.has(c),
        toggle: (c, v) => (v ? classes.add(c) : classes.delete(c)),
      },
      getBoundingClientRect: () => ({ left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, width: rect.width, height: rect.height }),
      getClientRects: () => [rect],
      getAttribute: () => null,
      setAttribute: () => {},
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      append: () => {},
      before: () => {},
      remove: () => {},
      matches: () => false,
    };
  }

  let viewportRect = { left: 0, top: 42, width: 1280, height: 758 };
  const topbar = makeEl("topbar", { left: 0, top: 0, width: 1280, height: 42 });
  const viewport = makeEl("viewport", viewportRect);
  viewport.getBoundingClientRect = () => ({ left: viewportRect.left, top: viewportRect.top, right: viewportRect.left + viewportRect.width, bottom: viewportRect.top + viewportRect.height, width: viewportRect.width, height: viewportRect.height });
  const dock = makeEl("dock", { left: 0, top: 0, width: 44, height: 380 }, { scrollHeight: 380 });
  const aiTools = makeEl("aiToolsSection", { left: 0, top: 0, width: 44, height: 180 });
  const zoomControls = makeEl("canvasZoomControls", { left: 12, top: 750, width: 140, height: 34 });
  const fitButton = makeEl("canvasFitContents", { left: 0, top: 0, width: 30, height: 30 });
  const lockButton = makeEl("canvasNavigationLock", { left: 0, top: 0, width: 30, height: 30 });
  const space = makeEl("space", { left: 0, top: 0, width: 0, height: 0 });
  const mapBySel = {
    ".topbar": topbar,
    "#viewport": viewport,
    ".primary-tools": dock,
    "#aiToolsSection": aiTools,
    "#canvasZoomControls": zoomControls,
    "#canvasFitContents": fitButton,
    "#canvasNavigationLock": lockButton,
  };
  const resizeCbs = [];
  let rafQueue = [];
  function flushRaf() {
    while (rafQueue.length) {
      const q = rafQueue;
      rafQueue = [];
      for (const fn of q) fn();
    }
  }
  const body = {
    dataset: { theme: "studio", canvasMode: "hand" },
    className: "",
    append: () => {},
    classList: { contains: () => false, toggle: () => {} },
  };
  const docEl = { lang: "en", dataset: {}, style: makeStyle() };
  const sandbox = {
    window: {
      innerHeight: 800,
      innerWidth: 1280,
      addEventListener: (ev, fn) => { if (ev === "resize") resizeCbs.push(fn); },
      dispatchEvent: () => {},
    },
    navigator: { platform: "MacIntel" },
    document: {
      body,
      documentElement: docEl,
      createElement: () => space,
      querySelector: sel => mapBySel[sel] || null,
      querySelectorAll: sel => {
        if (sel.includes(".primary-tools")) return [dock, aiTools, zoomControls];
        return [];
      },
      addEventListener: () => {},
      fonts: null,
    },
    Element: function () {},
    Event: function (t) { this.type = t; },
    MutationObserver: class { observe() {} },
    ResizeObserver: class { observe() {} },
    matchMedia: q => ({ matches: q.includes("min-width: 701px") }),
    getComputedStyle: () => ({ zoom: "1", display: "flex", visibility: "visible" }),
    requestAnimationFrame: fn => { rafQueue.push(fn); return rafQueue.length; },
    Math, JSON, Object, Map, Set, Array, String, Number, Boolean, parseFloat, Promise,
  };
  sandbox.window.matchMedia = sandbox.matchMedia;
  sandbox.window.getComputedStyle = sandbox.getComputedStyle;
  vm.runInNewContext(shellJs, sandbox);
  flushRaf();

  assert.equal(body.dataset.shellDockLayout, "left-rail");
  const railLeft = parseFloat(dock.style.getPropertyValue("--pe-shell-rail-left"));
  const aiTop = parseFloat(dock.style.getPropertyValue("--pe-shell-ai-top"));
  const toolsTop = parseFloat(dock.style.getPropertyValue("--pe-shell-tools-top"));
  const toolsX = parseFloat(dock.style.getPropertyValue("--pe-shell-tools-x"));

  assert.equal(railLeft, 12, "Left rail starts 12px from viewport left");
  assert.equal(toolsX, 66, "Popovers open 10px to the right of the 44px rail");
  assert.equal(aiTop - toolsTop, 388, "AI pill sits 8px below the 380px drawing tools");
  assert.ok(toolsTop >= 54, "Drawing tools clear the topbar");
  assert.ok(aiTop + 180 <= 800 - (16 + 34 + 12), "AI pill never collides with bottom-left zoom pill");

  // A short window shrinks the (scrolling) drawing tools so the AI pill below still fits.
  sandbox.window.innerHeight = 600;
  for (const cb of resizeCbs) cb();
  flushRaf();
  const shortRail = key => parseFloat(dock.style.getPropertyValue(`--pe-shell-${key}`));
  assert.equal(shortRail("tools-top"), 54, "Drawing tools start under the topbar");
  assert.equal(shortRail("ai-top"), shortRail("tools-top") + shortRail("tools-max-h") + 8, "AI pill follows the shortened drawing tools");
  assert.ok(shortRail("ai-top") + 180 <= 600 - (16 + 34 + 12), "AI pill still clears the zoom pill");
  sandbox.window.innerHeight = 800;

  // Simulate opening the left navigator sidebar (shifts viewport.left to 248px)
  viewportRect = { left: 248, top: 42, width: 1032, height: 758 };
  for (const cb of resizeCbs) cb();
  flushRaf();
  assert.equal(parseFloat(dock.style.getPropertyValue("--pe-shell-rail-left")), 260, "Left rail shifts right with open sidebar");
  assert.equal(parseFloat(dock.style.getPropertyValue("--pe-shell-tools-x")), 314, "Popovers shift right with open sidebar");
});

test("a 900px Canvas keeps the floating shelf and its menus left of the open line panel", () => {
  const source = require("../helpers/source.js").source("apps/web/canvas/app/smart-suggestions.js");
  const appJs = require("../../tooling/build/web.cjs").readable("app.js");
  const start = source.indexOf("  const ASSIST_CANVAS_MIN_WIDTH = 240;");
  const end = source.indexOf("  function fitDockedAssistMenu(bar) {", start);
  assert.ok(start >= 0 && end > start, "the floating placement limits are defined");

  // studio-shell.js reserves no strip below 901px, so the shelf measures the panel itself.
  let panelRect = { left:480, top:42, right:900, bottom:800, width:420, height:758 };
  const panel = { hidden:false, getBoundingClientRect: () => panelRect };
  const viewportAt = (left, width) => ({
    rect:{ left, top:42, right:left + width, bottom:800, width, height:758 },
    width, height:758, clientScaleX:1, clientScaleY:1,
  });
  let viewport = viewportAt(0, 900);
  const sandbox = {
    document: { querySelector: sel => (sel === "#projectLinesPanel" ? panel : null) },
    canvasViewportMetrics: () => viewport,
    Math,
  };
  vm.runInNewContext(source.slice(start, end), sandbox);

  assert.equal(sandbox.assistFloatingRightInset(), 420, "the open panel reserves its width at 900px too");
  assert.equal(sandbox.assistFloatingWidth(), 480, "the shelf works in the Canvas the panel leaves free");
  const shelf = Math.min(640, sandbox.assistFloatingWidth() - 16),
    shelfX = sandbox.assistFloatX(362, shelf, sandbox.assistFloatingWidth());
  assert.equal(shelf, 464, "the shelf narrows to the free Canvas");
  assert.equal(shelfX, 8, "the shelf starts at the left edge instead of running under the panel");
  assert.ok(shelfX + shelf <= 480, "the shelf ends left of the panel");
  assert.equal(sandbox.assistFloatX(520, 264, sandbox.assistFloatingWidth()), 208, "an action menu stops at the panel edge");
  assert.equal(sandbox.assistFloatX(520, 264, 480) + 264, 472, "a menu that starts under the panel moves clear of it");

  // The panel is measured in Canvas coordinates, not window ones.
  viewport = viewportAt(88, 812);
  assert.equal(sandbox.assistFloatingRightInset(), 420, "a left rail does not change the panel's Canvas edge");

  // A panel that covers nearly the whole Canvas keeps the shelf at a usable width.
  viewport = viewportAt(0, 500);
  panelRect = { left:80, top:42, right:500, bottom:800, width:420, height:758 };
  assert.equal(sandbox.assistFloatingWidth(), 240, "the shelf keeps 240px when the panel covers the rest");

  panel.hidden = true;
  viewport = viewportAt(0, 900);
  assert.equal(sandbox.assistFloatingRightInset(), 0, "a closed panel reserves nothing");
  assert.equal(sandbox.assistFloatX(362, 516, sandbox.assistFloatingWidth()), 362, "a closed panel leaves the shelf where it was");

  // The wiring: floating placement, its menus and its action layout all use that edge.
  assert.match(source, /x = assistFloatX\(x, w, canvasWidth\);/);
  assert.match(source, /x = assistFloatX\(\(previous\.x - previous\.panX\) \* state\.scale \/ previous\.scale \+ state\.panX, w, canvasWidth\)/);
  assert.match(source, /assistContentMask\(canvasWidth, height\)/);
  assert.match(source, /desired = assistFloatX\(left, menu\.offsetWidth, canvasWidth\)/);
  assert.match(source, /docked \? assistDockRightInset\(element\) : assistFloatingRightInset\(\)/);
  assert.match(source, /attributeFilter:\["class"\]/, "opening the panel repositions a shelf that is already visible");
  assert.match(appJs, /function assistFloatingRightInset\(\)/, "Built public/build/app.js includes the panel edge for the floating shelf");
});
