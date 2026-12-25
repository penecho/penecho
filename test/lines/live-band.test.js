"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const { source } = require("../helpers/source.js");

const js = source("apps/web/lines/live.js"), css = source("apps/web/lines/live.css"), core = source("apps/web/lines/core.js");
// The part of core.js that decides how a moving part is drawn, for one browser.
const helper = core.slice(core.indexOf("const MOVES_BOXES"), core.indexOf("function ic("));
const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
const SAFARI = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15";
function load(userAgent = CHROME) {
  const { document } = parseHTML('<!doctype html><html><body><div id="band"></div></body></html>');
  const ctx = vm.createContext({ document, console, navigator:{ userAgent }, setTimeout, clearTimeout, esc:s => String(s ?? ""), ic:() => '<svg class="ic"></svg>', agentInfo:() => ({ name:"Codex", mono:"C", color:"#8a4b2d" }) });
  vm.runInContext(`${helper}${js}\nglobalThis.api = { paintLive, liveTentacle, liveLayout, liveAlong };`, ctx, { filename:"live.js" });
  return { ...ctx.api, host:document.querySelector("#band") };
}
const tool = (name, target) => ({ kind:"tool", verb:name, tool:name, name, target, state:"running" });
// The dot's points as the page gives them to lv-dot-run.
const pointsOf = dot => { const at = {}; for (const [, axis, k, v] of (dot.getAttribute("style") || "").matchAll(/--([xy])(\d):\s*(-?[\d.]+)px/g)) (at[k] ||= {})[axis] = Number(v); return Object.keys(at).sort((a, b) => a - b).map(k => [at[k].x, at[k].y]); };

// PE: with <animateMotion> in the picture, the page laid itself out 60 times a second for as long as an agent worked (about a quarter of a core).
test("the live picture moves only by CSS, and its dot only by a transform", () => {
  assert.doesNotMatch(js.replace(/^\s*\/\/.*$/gm, ""), /<animate|<set\b/, "no SVG animation tag in the picture");
  const run = /@keyframes lv-dot-run \{([\s\S]*?)\n\}/.exec(css)[1];
  assert.deepEqual([...new Set([...run.matchAll(/([a-z-]+):/g)].map(m => m[1]))], ["transform"]);
  const { liveTentacle, liveLayout } = load(), steps = liveTentacle(liveLayout(false), 0, false).dots.length;
  const stops = [...run.matchAll(/([\d.]+)% \{ transform: translate\(var\(--x(\d)\), var\(--y(\d)\)\); \}/g)];
  assert.equal(stops.length, steps);
  stops.forEach((m, k) => { assert.equal(Number(m[1]), k * 100 / (steps - 1)); assert.equal(m[2], String(k)); assert.equal(m[3], String(k)); });
});

test("the dot runs from the head to the stop of each leg at one speed", () => {
  const { liveTentacle, liveLayout } = load();
  for (const small of [false, true]) for (let i = 0; i < 10; i++) {
    const leg = liveTentacle(liveLayout(small), i, small), dots = leg.dots;
    for (const [end, dot] of [[leg.p0, dots[0]], [leg.p3, dots.at(-1)]]) assert.ok(Math.hypot(end[0] - dot[0], end[1] - dot[1]) < .1, `leg ${i} ends where it did`);
    const far = dots.slice(1).map((d, k) => Math.hypot(d[0] - dots[k][0], d[1] - dots[k][1])), mean = far.reduce((a, b) => a + b) / far.length;
    for (const one of far) assert.ok(Math.abs(one - mean) < mean * .2, `leg ${i}${small ? " small" : ""}: ${far.map(n => n.toFixed(1))}`);
  }
});

test("the dot shows while a tool runs, on that tool's leg, and is hidden otherwise", () => {
  const idle = load();
  idle.paintLive(idle.host, "codex", [], 0);
  assert.ok(idle.host.querySelector(".lv-dot").hasAttribute("hidden"));
  const { paintLive, host } = load();
  paintLive(host, "codex", [tool("Read", "a.js")], 0);
  const dot = host.querySelector(".lv-dot");
  assert.ok(!dot.hasAttribute("hidden"));
  const first = pointsOf(dot);
  assert.equal(first.length, 9);
  paintLive(host, "codex", [tool("Read", "a.js"), tool("Read", "b.js")], 0);
  assert.deepEqual(pointsOf(dot), first, "the same leg: nothing is set again");
  paintLive(host, "codex", [tool("Read", "a.js"), tool("Edited", "b.js")], 0);
  assert.notDeepEqual(pointsOf(dot), first, "another tool, another leg");
  assert.equal(dot.querySelectorAll(".lv-dot-b").length, 2);
});

test("a leg's dashes are where a stroke of 10 every 84 would be, and shorten to nothing at the stop", () => {
  const { liveTentacle, liveLayout, liveAlong } = load();
  for (const small of [false, true]) for (let i = 0; i < 10; i++) {
    const { dashes, dots } = liveTentacle(liveLayout(small), i, small), where = `leg ${i}${small ? " small" : ""}`;
    const long = dots.slice(1).reduce((sum, d, k) => sum + Math.hypot(d[0] - dots[k][0], d[1] - dots[k][1]), 0);
    assert.equal(dashes.length, Math.ceil(long / 84) + 1, where);
    for (const dash of dashes) assert.equal(dash.length, 9);
    // The one at the stop is whole at first, gone by the next step, and stays gone.
    assert.deepEqual(Array.from(dashes[0], d => d[3]), [1, 0, 0, 0, 0, 0, 0, 0, 0], where);
    // One round ends where the dash before it began: nothing jumps when the round starts again.
    for (let n = 1; n < dashes.length; n++) {
      const [x, y, deg, size] = dashes[n].at(-1), [x0, y0, deg0] = dashes[n - 1][0];
      assert.equal(size, 1);
      assert.ok(Math.hypot(x - x0, y - y0) < .2 && Math.abs(Math.sin((deg - deg0) * Math.PI / 180)) < .01, `${where}: dash ${n} hands over`);
      for (let k = 1; k < 9; k++) assert.ok(Math.abs(dashes[n][k][2] - dashes[n][k - 1][2]) < 90, `${where}: never turns the long way round`);
    }
  }
  const straight = liveAlong([[0, 0], [10, 0], [20, 0], [30, 0]]);
  assert.ok(Math.abs(straight.length - 30) < 1e-9);
  for (const far of [-3, 0, 12.3, 30, 34]) { const [x, y, deg] = straight.place(far); assert.ok(Math.abs(x - far) < 1e-6 && Math.abs(y) < 1e-9 && deg === 0, `${far} along`); }
});

test("every dash in the page carries each of its places for tk-a-recall", () => {
  const { paintLive, host } = load(), run = css.slice(css.indexOf("@keyframes tk-a-recall {"));
  paintLive(host, "codex", [{ ...tool("Read", "a.js"), state:"done" }], 0);
  assert.ok(host.querySelector(".lv").classList.contains("is-thinking"));
  assert.ok(host.querySelector('.lv-leg[data-stop="files"]').classList.contains("used"));
  const dashes = [...host.querySelectorAll(".tk-a-dash")];
  assert.ok(dashes.length >= 20);
  for (const dash of dashes) for (let k = 0; k < 9; k++) {
    assert.match(dash.getAttribute("style"), new RegExp(`--d${k}:translate\\(-?[\\d.]+px,-?[\\d.]+px\\) rotate\\(-?[\\d.]+deg\\) scaleX\\([01]\\)`));
    assert.ok(run.includes(`${k * 12.5}% { transform: var(--d${k});`));
  }
});

// On a Retina screen, and on the Line page's 110%, Chromium moves a part of an SVG by working out the page's style on every frame. It moves a page box alone.
test("in Chrome and the desktop app every part that moves is a page box, and in Safari a plain group", () => {
  const moving = [...new Set([...css.matchAll(/([^{}]+)\{[^{}]*\banimation:(?! none)[^{}]*\}/g)].flatMap(m => m[1].split(","))
    .map(one => one.trim().split(/\s+/).pop()).filter(one => !one.includes("::") && one !== ".lv-leg-fill" && !one.includes("lv-state-pill")).map(one => one.split(".")[1]))];
  assert.ok(moving.length >= 14, moving.join(" "));
  for (const [browser, tag] of [[CHROME, "div"], [SAFARI, "g"]]) for (const phase of ["running", "done"]) {
    const { paintLive, host } = load(browser);
    paintLive(host, "codex", [{ ...tool("Read", "a.js"), state:phase }], 0);
    for (const name of moving) {
      const parts = [...host.querySelectorAll(`.${name}`)];
      assert.ok(parts.length, `${name} is drawn`);
      for (const part of parts) assert.equal(part.tagName.toLowerCase(), tag, name);
    }
    assert.equal(host.querySelectorAll("foreignObject").length > 0, tag === "div");
  }
});

// A hidden <g> keeps its children's animations running, at full cost: found when the hidden thought bubble cost as much as the whole picture.
test("a part that is not shown is hidden itself, not only by the group around it", () => {
  const hidden = /([^{}]+)\{ display: none; \}\n\.lv\.is-thinking :is/.exec(css)[1];
  for (const name of [".tk-a-trail", ".tk-a-medallion", ".tk-a-ripple", ".aha-ring", ".tk-sheen", ".aha-flash", ".tk-a-dash", ".aha-rays", ".lv-dot[hidden] .lv-dot-b"]) assert.ok(hidden.includes(name), name);
  assert.doesNotMatch(css, /\.lv-thought/, "the group is not what is switched");
});
