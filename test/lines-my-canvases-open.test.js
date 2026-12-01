"use strict";
require("./helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// A click on a Canvas card opens the Canvas on My Canvases, and the viewer first on a project's listing.
function harness(myCanvases) {
  const calls = [];
  const canvas = { key:"files/canvases/a.json", source:"files/canvases/a.json", title:"A", kind:"canvas", canvas:{ path:"files/canvases/a.json", topic:"" } };
  const p = { id:"p", myCanvases, pictures:[], files:[], lines:[] };
  const context = vm.createContext({
    console, document:{ addEventListener() {} }, addEventListener() {}, ICONS:{}, ACT:{}, Pano:{},
    S:{ cur:"p", route:{ view:"files" }, data:{ p } }, HOSTED:false, EMBED:false,
    CSS:{ escape:s => s }, sessionStorage:{ getItem:() => null, removeItem() {} },
    $:() => null, $$:() => [], project:() => p, esc:s => String(s), ic:() => "", can:() => true,
  });
  const run = code => vm.runInContext(code, context);
  for (const file of ["desk.js", "files.js", "files-view.js"]) run(fs.readFileSync(path.join(__dirname, "../public/lines", file), "utf8"));
  context.record = (kind, arg) => calls.push([kind, arg]);
  context.item = canvas;
  run(`flShown = () => [item]; flStacked = list => list; flItems = () => [item];
    canvasUrl = (p, o) => 'canvas:' + o.source; openCanvasPage = url => record('canvas', url); fvOpen = (p, key) => record('viewer', key);`);
  return { calls, click:() => run(`ACT['file-pick']({ dataset:{ key:item.key }, closest:() => null }, { target:{ closest:() => null } })`) };
}

test("My Canvases opens a Canvas with one click", () => {
  const h = harness(true);
  h.click();
  assert.deepEqual(h.calls, [["canvas", "canvas:files/canvases/a.json"]]);
});

test("a project's listing still shows the Canvas in the viewer first", () => {
  const h = harness(false);
  h.click();
  assert.deepEqual(h.calls, [["viewer", "files/canvases/a.json"]]);
});
