"use strict";
require("../helpers/safety.js");
// A Widget's place and size are a rule in the Canvas page's own stylesheet (strict CSP: no style attributes).
// When that sheet is not found, every Widget sits at the top left of every Canvas, 300 by 150.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { ROOT, source } = require("../helpers/source.js");

const runtime = source("apps/web/canvas/app/canvas-runtime.js"), state = source("apps/web/canvas/app/core/state.js");
const take = (text, name) => { const start = text.indexOf(`  function ${name}(`); assert.ok(start >= 0, name); return text.slice(start, text.indexOf("\n  }\n", start) + 4); };

class Declaration {
  setProperty(name, value) { this[name] = value; }
  removeProperty(name) { delete this[name]; }
}
const sheetAt = href => ({ href, cssRules:[], insertRule(text, index) { this.cssRules.splice(index, 0, { selectorText:text.split("{")[0].trim(), style:new Declaration() }); return index; } });
// The sheets as the browser lists them: what index.html names, with the hash the server adds.
const pageSheets = () => [...fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8").matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(match => sheetAt(`http://127.0.0.1:3888/${match[1]}?v=d76bb589a4`));

function canvasWith(styleSheets) {
  const context = {
    state:{ scale:.5, panX:-3700, panY:-3700, widgets:[], textEditorStyleSheet:null }, runtimeStyleRules:new Map(), view:{ classList:{ add() {} } }, window:{},
    document:{ styleSheets, body:{ classList:{ contains:() => false } } },
    companionResponsiveDiagramFrame:() => null, updateWidgetRenderVisibility() {}, sendWidgetHostState() {},
  };
  vm.runInNewContext(`${take(state, "runtimeElementStyle")}
    ${["textEditorStyleSheet", "addWidgetStyleRule", "syncCanvasWidgetCarrier", "positionWidget"].map(name => take(runtime, name)).join("\n")}
    let canvasWidgetCarrierPanX = NaN, canvasWidgetCarrierPanY = NaN, canvasWidgetCarrierPreviewScale = NaN;
    Object.assign(globalThis, { addWidgetStyleRule, syncCanvasWidgetCarrier, positionWidget, textEditorStyleSheet, runtimeStyleRules });`, context);
  return context;
}
const clock = (id, x, y) => ({ id, x, y, w:1800, h:1125, contentW:1200, contentH:750, shell:{} });

test("each Widget is shown at its saved place, with the stylesheet the Canvas page really loads", () => {
  const canvas = canvasWith(pageSheets()), first = clock("widget-1", 8800, 8100), second = clock("widget-2", 2000, 2000);
  canvas.syncCanvasWidgetCarrier();
  for (const widget of [first, second]) { canvas.addWidgetStyleRule(widget); canvas.positionWidget(widget); }
  assert.ok(first.styleRule && second.styleRule, "the page's stylesheet takes the Widget's rule");
  assert.equal(first.styleRule.style.transform, "translate3d(4400px,4050px,0) scale(0.75,0.75)");
  assert.equal(second.styleRule.style.transform, "translate3d(1000px,1000px,0) scale(0.75,0.75)");
  assert.equal(first.styleRule.style.width, "1200px");
  assert.equal(first.styleRule.style.height, "750px");
  assert.equal(canvas.runtimeStyleRules.get("canvas-widget-carrier").style["--canvas-widget-pan-x"], "-3700px", "the layer moves with the Canvas");
});

test("the Canvas page's stylesheet is told apart from others, and a page still naming style.css keeps working", () => {
  const other = sheetAt("http://127.0.0.1:3888/remote-canvas.css"), own = sheetAt("https://penecho.ai/canvas/style.css?v=1");
  assert.equal(canvasWith([other]).textEditorStyleSheet(), null);
  assert.equal(canvasWith([other, own]).textEditorStyleSheet(), own);
});
