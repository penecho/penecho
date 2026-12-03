"use strict";
require("./helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// My Canvases brings Canvases in from the Library in Project settings, not on its page; Cloud's page has no Open Library or Add files.
function page({ hosted, myCanvases }) {
  const p = { id:"p", name:"My Canvases", myCanvases, pictures:[], files:[], lines:[] };
  const context = vm.createContext({
    console, document:{ addEventListener() {} }, addEventListener() {}, ICONS:{}, ACT:{}, Pano:{}, requestAnimationFrame() {},
    S:{ cur:"p", route:{ view:"canvases" }, data:{ p } }, HOSTED:hosted ? {} : false, EMBED:false,
    CSS:{ escape:s => s }, sessionStorage:{ getItem:() => null, removeItem() {} },
    $:() => null, $$:() => [], project:() => p, esc:s => String(s), ic:() => "", can:() => true,
  });
  const run = code => vm.runInContext(code, context);
  for (const file of ["desk.js", "files.js", "files-view.js"]) run(fs.readFileSync(path.join(__dirname, "../public/lines", file), "utf8"));
  run("flBodyHTML = () => ''; flChosen = () => null; fvBackTo = () => null;");
  return run("canvasesHTML(S.data.p)");
}

test("My Canvases page header has no Library buttons, and Cloud's has no Add files", () => {
  for (const hosted of [false, true]) {
    const html = page({ hosted, myCanvases:true });
    assert.doesNotMatch(html, /canvas-library|hosted-library|Open Library/);
    assert.match(html, /data-act="new-canvas"/);
    assert.equal(/data-act="file-add"/.test(html), !hosted, hosted ? "Cloud" : "local");
  }
  assert.match(page({ hosted:true, myCanvases:false }), /data-act="file-add"/, "other Cloud projects keep Add files");
});

test("Project settings of My Canvases alone offers Bring in from the Library", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/lines/pages.js"), "utf8");
  const settings = src.slice(src.indexOf("function settingsHTML("), src.indexOf("// Light, Dark or System"));
  assert.match(settings, /\$\{p\.myCanvases \? `<section class="set-row" aria-label="Canvas library">[^`]*data-act="canvas-library"/);
});
