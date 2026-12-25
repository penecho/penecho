"use strict";
require("../helpers/safety.js");
// A Canvas opened beside its panel: what is on it must stand clear of the panel and of the tools at the left edge.
const test = require("node:test"), assert = require("node:assert/strict"), vm = require("node:vm");
const { source } = require("../helpers/source.js");
const navigation = source("apps/web/canvas/app/canvas-navigation.js"), viewFile = source("apps/web/canvas/app/project-lines-bridge/view.js"),
  leaveFile = source("apps/web/canvas/app/project-lines-bridge/leave.js"), start = source("apps/web/lines/main/start.js"), render = source("apps/web/lines/main/render.js");
const cut = (text, name) => { const from = text.indexOf(`  function ${name}(`); assert.ok(from >= 0, name); return text.slice(from, text.indexOf("\n  }\n", from) + 5); };

function page({ pluginsReady = true } = {}) {
  const frames = [], widget = { id:"w", x:2000, y:2000, w:1800, h:1125 };
  const page = { panel:false, frames, widget };
  const state = page.state = { scale:.5678571428571428, panX:-1090.2857142857142, panY:-1028.1339285714284, widgets:[widget], navigationLocked:false, drawing:null };
  const rects = { ".primary-tools":{ left:12, top:67, right:56, bottom:535, width:44, height:468 } };
  const ctx = {
    state, SIZE:12000, tiles:new Map(), Math, Number, Boolean, performance:{ now:() => 0 }, projectLinesRun:{},
    document:{ querySelector:selector => selector.startsWith("#projectLinesPanel") ? (page.panel ? "panel" : null) : rects[selector] ? selector : null },
    canvasElementLayoutRect:element => element === "panel" ? { left:786, top:0, right:1113, bottom:854, width:327, height:854 } : rects[element] || null,
    canvasViewportMetrics:() => ({ width:1113, height:854 }),
    visibleInkBounds:() => null, imageBounds:() => null, textBoxBounds:() => null, animationBounds:() => null,
    widgetRuntimeEnabled:() => pluginsReady, widgetBox:({ x, y, w, h }) => ({ x, y, w, h }),
    widgetBounds:() => pluginsReady ? { x:widget.x, y:widget.y, w:widget.w, h:widget.h } : null,
    unionLocalBounds:(a, b) => a && b ? { x:Math.min(a.x, b.x), y:Math.min(a.y, b.y), w:Math.max(a.x + a.w, b.x + b.w) - Math.min(a.x, b.x), h:Math.max(a.y + a.h, b.y + b.h) - Math.min(a.y, b.y) } : a || b,
    requestCanvasNavigationPreview() {}, requestCoordinatesUpdate() {}, projectLinesRememberView() {},
    requestAnimationFrame:run => frames.push(run), cancelAnimationFrame:id => { frames[id - 1] = null; },
  };
  const code = [cut(navigation, "canvasFitViewportSize"), cut(navigation, "canvasContentsBounds"), cut(navigation, "canvasLeftToolsEdge"), cut(navigation, "keepCanvasContentsClearOfPanel"),
    cut(viewFile, "projectLinesClearScreenRect"), cut(viewFile, "projectLinesFocusWidgets"), cut(viewFile, "projectLinesKeepClearOfPanel"),
    leaveFile.match(/  let projectLinesFocusAnim = .*;\n/)[0], cut(leaveFile, "projectLinesCancelFocus")].join("\n");
  page.api = vm.runInNewContext(`(() => {${code}\nreturn { projectLinesKeepClearOfPanel, projectLinesFocusWidgets, canvasContentsBounds };})()`, ctx);
  page.settle = () => { for (let i = 0; i < frames.length; i++) frames[i]?.(1000); };
  page.box = () => ({ left:state.panX + widget.x * state.scale, right:state.panX + (widget.x + widget.w) * state.scale });
  return page;
}
const clear = ({ left, right }) => { assert.ok(left >= 56, `left ${left} is under the tools`); assert.ok(right <= 786, `right ${right} is under the panel`); };

test("Opening the panel moves a Widget clear of the panel and of the tools at the left edge", () => {
  const p = page(); p.panel = true;
  assert.equal(p.api.projectLinesKeepClearOfPanel(), true); clear(p.box());
});
test("A Widget whose plugin is still loading is moved clear too", () => {
  const p = page({ pluginsReady:false }); p.panel = true;
  assert.equal(p.api.canvasContentsBounds()?.w, 1800);
  assert.equal(p.api.projectLinesKeepClearOfPanel(), true); clear(p.box());
});
test("A view still moving when the panel opens is aimed at what the panel leaves", () => {
  const p = page();
  assert.equal(p.api.projectLinesFocusWidgets(p.widget), true, "it starts under the tools, so it moves");
  p.panel = true; p.api.projectLinesKeepClearOfPanel(); p.settle(); clear(p.box());
});
test("A view zoomed in on a detail stays where it was left", () => {
  const p = page(); p.panel = true; Object.assign(p.state, { scale:2, panX:-4500, panY:-4500 });
  assert.equal(p.api.projectLinesKeepClearOfPanel(), false); assert.equal(p.state.scale, 2); assert.equal(p.state.panX, -4500);
});
test("Loading a Canvas's own address does not put the project's address over it", () => {
  const line = start.match(/S\.bootingFirstCanvas = (Boolean\(.*\));/)[1];
  assert.equal(vm.runInNewContext(line, { firstCanvasTarget:null, initialCanvasHash:{ project:"p" }, Boolean }), true);
  assert.equal(vm.runInNewContext(line, { firstCanvasTarget:null, initialCanvasHash:null, Boolean }), false);
  assert.match(cut(render.replace(/^function/gm, "  function").replace(/^}/gm, "  }"), "syncHash"), /S\.bootingFirstCanvas[^\n]*\) return;/);
});
