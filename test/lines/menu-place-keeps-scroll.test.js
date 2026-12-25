"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// The agent picker re-places its menu each time quotas refresh (every 1.5 s while one is refreshing).
// placeMenu briefly lets the menu grow to the whole window to measure it; a browser then clamps the
// scroll position, so a list the person had scrolled jumped back to the top.
const source = require("../helpers/source.js").source("apps/web/lines/core.js");
function functionSource(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is in core.js`);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`${name} has no end`);
}

// A menu that behaves like a scrolling box: reading its size lays it out and clamps scrollTop.
function fakeMenu(contentHeight) {
  let scroll = 0;
  const m = {
    style: { maxHeight: "", left: "", top: "" },
    get scrollTop() { return scroll; },
    set scrollTop(v) { scroll = Math.max(0, Math.min(v, contentHeight - this.height())); },
    height() { const max = parseFloat(this.style.maxHeight); return Number.isFinite(max) ? Math.min(contentHeight, max) : contentHeight; },
    layout() { this.scrollTop = scroll; const h = this.height(); return { left:8, top:0, right:420, bottom:h, width:412, height:h }; },
  };
  return m;
}

function sandbox() {
  const ctx = vm.createContext({
    Math, Number,
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    pageViewport: () => ({ width:1280, height:1000, scale:1 }),
    pagePoint: (x, y) => ({ x, y }),
    pageRect: el => (el.layout ? el.layout() : el.rect),
    menuAnchorRect: a => a.rect,
    currentMenuAnchor: () => null,
    menuAlign: "left",
    closeMenu: () => {},
    $: () => null,
  });
  vm.runInContext(functionSource("placeMenu"), ctx);
  return ctx;
}

test("re-placing an open menu keeps the person's scroll position", () => {
  const ctx = sandbox();
  // The composer's agent button sits near the bottom, so the menu opens upward with less room than the window.
  const anchor = { rect:{ left:200, right:520, top:900, bottom:936, width:320, height:36 } };
  const menu = fakeMenu(950);
  ctx.placeMenu(menu, anchor, "left");
  assert.equal(menu.style.maxHeight, "886px");
  menu.scrollTop = 60;
  assert.equal(menu.scrollTop, 60);
  ctx.placeMenu(menu, anchor, "left");
  assert.equal(menu.scrollTop, 60, "a quota refresh must not scroll the list back");
});
