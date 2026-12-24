require("../helpers/safety.js");
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "../..");
const readFile = rel => require("../helpers/source.js").source(rel);

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`unterminated function ${name}`);
}

test("live ink uses midpoint quadratic B-spline and defers desktop tile commits until pointerup", () => {
  const runtime = readFile("apps/web/canvas/app/canvas-runtime.js");
  const ops = [];
  const committed = [];
  const makeCtx = () => ({
    save() {},
    restore() {},
    setTransform() {},
    translate() {},
    scale() {},
    beginPath() { ops.push(["beginPath"]); },
    moveTo(x, y) { ops.push(["moveTo", x, y]); },
    lineTo(x, y) { ops.push(["lineTo", x, y]); },
    quadraticCurveTo(cpx, cpy, x, y) { ops.push(["quadraticCurveTo", cpx, cpy, x, y]); },
    stroke() { ops.push(["stroke"]); },
    rect() {},
    clip() {},
    clearRect() {},
    drawImage() {},
  });
  const liveInkCtx = makeCtx();
  const inkCtx = makeCtx();
  const ctx = vm.createContext({
    SIZE: 32768,
    devicePixelRatio: 2,
    window: {},
    state: { panX: 0, panY: 0, scale: 1, inkColor: "#111", drawing: null, sharpOverlays: new Set() },
    liveInkCtx,
    inkCtx,
    liveInkLayer: { width: 1000, height: 800 },
    inkLayer: { width: 1000, height: 800 },
    liveInkNeedsWarmup: true,
    valid: p => Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y)),
    renderInkLayer() {},
    clearLiveInkLayer() {},
    scheduleLiveInkLayerWarmup() {},
    requestAnimationFrame: () => 1,
    dot: (p, erase, size) => committed.push(["dot", p, erase, size]),
    stroke: (a, b, erase, size) => committed.push(["stroke", a, b, erase, size]),
    strokeQuad: (a, cp, b, erase, size) => committed.push(["strokeQuad", a, cp, b, erase, size]),
  });

  const snippet = [
    "let liveInkPaintBatch = null;",
    "const LIVE_INK_COMMIT_SAMPLE_BATCH = 16;",
    "let committedInkRenderFrame = 0;",
    "let fastBlitLiveInkToInk = false;",
    extractFunction(runtime, "beginLiveInkPaint"),
    extractFunction(runtime, "flushLiveInkPaintBatch"),
    extractFunction(runtime, "endLiveInkPaint"),
    extractFunction(runtime, "paintInkDisplaySegment"),
    extractFunction(runtime, "paintInkDisplayQuad"),
    extractFunction(runtime, "liveInkMidpoint"),
    extractFunction(runtime, "appendLiveInkSample"),
    extractFunction(runtime, "finishLiveInkTail"),
    extractFunction(runtime, "commitLiveInkDrawingProgress"),
    "globalThis.api = { beginLiveInkPaint, endLiveInkPaint, appendLiveInkSample, finishLiveInkTail, commitLiveInkDrawingProgress };",
  ].join("\n");
  vm.runInContext(snippet, ctx);

  const drawing = { samples: [], committedSamples: 0, erase: false, color: "#111" };
  // Simulate 25 tight mouse moves (3 px apart — below old DRAWING_BEND_MIN_PX = 8)
  ctx.api.beginLiveInkPaint(drawing);
  for (let i = 0; i < 25; i++) {
    ctx.api.appendLiveInkSample(drawing, { x: 100 + i * 3, y: 100 + Math.sin(i * 0.4) * 4 }, 3);
    assert.equal(ctx.api.commitLiveInkDrawingProgress(drawing, false), false, "mid-drag desktop commit must be deferred");
  }
  ctx.api.endLiveInkPaint();

  assert.equal(committed.length, 0, "no tile commits should occur during drag even past 16 samples");
  const quadOps = ops.filter(op => op[0] === "quadraticCurveTo");
  assert.equal(quadOps.length, 23, "every interior sample (n - 2) must emit a midpoint quadraticCurveTo");

  ctx.api.finishLiveInkTail(drawing);
  assert.equal(ctx.api.commitLiveInkDrawingProgress(drawing, true), true, "pointerup force commit must succeed");
  assert.equal(committed.filter(c => c[0] === "dot").length, 1);
  assert.equal(committed.filter(c => c[0] === "strokeQuad").length, 23);
  assert.equal(committed.filter(c => c[0] === "stroke").length, 2, "start half-segment + final tail segment");
});

test("ink tiles avoid willReadFrequently and desktop liveInkLayer avoids unconditional desynchronized", () => {
  const runtime = readFile("apps/web/canvas/app/canvas-runtime.js");
  const tileFn = extractFunction(runtime, "tile");
  assert.doesNotMatch(tileFn, /willReadFrequently/, "live ink tiles must stay GPU-accelerated");

  const core = readFile("apps/web/canvas/app/core.js");
  assert.match(core, /liveInkLayer\.getContext\("2d",\s*window\.PenEchoIPadCanvas\s*\?\s*\{\s*desynchronized:\s*true\s*\}\s*:\s*undefined\)/);
});

test("ui-bootstrap defers cross-iframe focus on stroke start and skips forward-extrapolating canvasDrawingBend", () => {
  const bindings = readFile("apps/web/canvas/app/ui-bootstrap.js");
  const updateFn = extractFunction(bindings, "updateActiveCanvasDrawing");
  assert.doesNotMatch(updateFn, /canvasDrawingBend/, "updateActiveCanvasDrawing must feed real coalesced points directly to the quadratic B-spline");

  const downFn = extractFunction(bindings, "handleCanvasPointerDown");
  assert.match(downFn, /pendingCanvasFocus\s*=\s*true/, "stroke-starting pointerdown must defer cross-iframe focus");

  const flushFn = extractFunction(bindings, "flushPendingCanvasFocus");
  const endFn = extractFunction(bindings, "end");
  for (const pointerType of ["touch", "mouse", "pen"]) {
    const focusCalls = [];
    const finished = [];
    const screen = { focus: opts => focusCalls.push(Boolean(opts && opts.preventScroll)) };
    const state = {
      pendingCanvasFocus: true,
      drawing: { id: 7, erase: false },
      pointers: new Map([[7, { x: 10, y: 10 }]]),
      touches: new Map(pointerType === "touch" ? [[7, { x: 10, y: 10 }]] : []),
      viewMode: false,
      widgetActivationTap: null,
      handGestureIncludesWidget: false,
      widgetGesture: null,
      imageGesture: null,
      pendingGesture: null,
      animationGesture: null,
      areaEraseGesture: null,
      selectionGesture: null,
      textTap: null,
      panGesture: null,
      pointerPreview: null,
    };
    const ctx = vm.createContext({
      state,
      screen,
      document: { activeElement: { id: "canvasDocumentName" }, hasFocus: () => true },
      coordinatesUpdatePending: false,
      assistShapePointerUp: () => false,
      startPendingTouchInk() {},
      updateActiveCanvasDrawing() {},
      finishDrawing: type => { finished.push(type); state.drawing = null; },
      finishHandCanvasTap() {},
      finishCanvasNavigationPreview() {},
      canvasAgentNavigationPointerDidEnd() {},
      finishHandObjectFocus() {},
      finishWidgetRefineTouch() {},
      finishCanvasWidgetGestureResetTap() {},
      setNavigating() {},
    });
    vm.runInContext(`${flushFn}\n${endFn}\nglobalThis.end = end;`, ctx);
    ctx.end({ type: "pointerup", pointerId: 7, pointerType, clientX: 10, clientY: 10 });
    assert.equal(state.pendingCanvasFocus, false, `${pointerType} pointerup must clear pendingCanvasFocus`);
    assert.deepEqual(focusCalls, [true], `${pointerType} pointerup must return focus to screen with preventScroll`);
    assert.deepEqual(finished, [pointerType], `${pointerType} pointerup must finish active drawing`);
  }
});

test("studio-shell freezes navigation chrome and dock layout while #viewport.is-drawing is active", () => {
  const shell = readFile("apps/web/canvas/kit/studio-shell.js");
  assert.match(shell, /function syncNavigationChrome\(\)[\s\S]*?if\s*\(classes\.contains\("is-drawing"\)\)\s*return;/);
  assert.match(shell, /function layoutDock\([\s\S]*?motionViewport\?\.classList\.contains\("is-drawing"\)/);
  assert.match(shell, /function scheduleDockLayout\(\)[\s\S]*?motionViewport\?\.classList\.contains\("is-drawing"\)/);
});

test("post-stroke raster readbacks and bare-hover assist reopen defer while pointer is moving", () => {
  const penIntel = readFile("apps/web/canvas/app/pen-intelligence.js");
  assert.match(penIntel, /lastCanvasPointerMoveAt[\s\S]*?moveAgo < 350/);

  const smart = readFile("apps/web/canvas/app/smart-suggestions.js");
  assert.match(smart, /function moveAssistReopenPointer\(event\)[\s\S]*?reopenHoverTimer\s*=\s*setTimeout/);
  assert.match(smart, /lastCanvasPointerMoveAt[\s\S]*?moveAgo < 300/);
});
