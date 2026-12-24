"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const ROOT = path.join(__dirname, "../..");

function loadTableUi() {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const line = { id:"tables", stations:[] };
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files:[], pictures:[] };
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S:{ route:{ view:"line", line:line.id }, docs:{} },
    ACT:{}, SEND:{}, LINE_STATUS, HOSTED:false, EMBED:false,
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:id => `<span class="av">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:id || "Agent" }),
    project:() => proj,
    allLines:p => p?.lines || [],
    docByPath:() => null,
    canvasByPath:() => null,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    pptDownloadButton:() => "",
    FILE_ICON:() => "doc",
    lineOfDoc:() => null,
    statusDots:() => "",
    toast:() => {},
    loadState:async () => {},
    saveDoc:async () => ({}),
    render:() => {},
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), context, { filename:"line.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/markdown.js"), context, { filename:"markdown.js" });
  return { document, proj, context };
}

const floorOf = th => {
  const m = /--md-floor:\s*([\d.]+)em/.exec(th.getAttribute("style") || "");
  return m ? Number(m[1]) : 0;
};
const renderBoth = (context, proj, source) => [context.renderMd(source, proj), context.sayHTML(source)];

test("Chinese tables keep 2-5 character labels on one line instead of stacking one character per line (image-204)", () => {
  const { context, document, proj } = loadTableUi();
  const notes = "| 编号 | 你的批注 | AI 需要完成的事情 |\n|---|---|---|\n| C1 | 按钮太大 | 缩小按钮 |\n| C2 | 靠近一点 | 减少两个区域之间的间距 |\n| C3 | 删除这里 | 删除指定模块 |\n| C4 | 标题更突出 | 调整标题视觉层级 |";
  const results = "| 修改内容 | 结果 |\n|---|---|\n| 按钮缩小 | ✅ 已完成 |\n| 间距调整 | ✅ 已完成 |\n| 删除模块 | ✅ 已完成 |\n| 标题突出 | ⚠️ 需要进一步确认 |";
  for (const html of renderBoth(context, proj, `${notes}\n\n${results}`)) {
    document.querySelector("#view").innerHTML = html;
    const [one, two] = document.querySelectorAll("#view table");
    assert.equal(document.querySelectorAll("#view .md-cell-compact").length, 0);
    const [id, note, todo] = one.querySelectorAll("th");
    assert.ok(floorOf(id) >= 1.5, "编号 column keeps two characters side by side");
    assert.ok(floorOf(note) >= 5, "你的批注 column fits 标题更突出 on one line");
    assert.ok(floorOf(todo) >= 9 && floorOf(todo) <= 10, "the task column stays capped");
    for (const cell of [id, note, ...one.querySelectorAll("td:nth-child(1), td:nth-child(2)")]) {
      assert.ok(cell.classList.contains("md-nw"), `${cell.textContent} stays on one line`);
    }
    const [change, result] = two.querySelectorAll("th");
    assert.ok(floorOf(change) >= 4, "修改内容 fits on one line");
    assert.ok(floorOf(result) >= 8, "⚠️ 需要进一步确认 fits on one line");
  }
});

test("English comparison tables keep a roomy row-label column and whole words (image-186)", () => {
  const { context, document, proj } = loadTableUi();
  const comparison = "| | Inline Ledger | Impact Scorecard | Quality Receipt |\n|---|---|---|---|\n| **First glance** | Each step owns its own findings and closure in place | Executive scorecard at top | Calm thread + single summary receipt bar above result |\n| **What a step found** | Severity + category pills | Categorized tiles | One-line summary on receipt |\n| **How PenEcho helped** | Quiet proof strip directly under workflow header | Integrated along the bottom bar | Itemized dotted-leader receipt |";
  const wide = "| # | P0 | Result | Evidence | Required fix | Status |\n|---|---|---|---|---|---|\n| 1 | P0 | A readable result | Browser proof | Done | Ready |";
  for (const html of renderBoth(context, proj, `${comparison}\n\n${wide}`)) {
    document.querySelector("#view").innerHTML = html;
    const [four, six] = document.querySelectorAll("#view table");
    assert.equal(four.querySelectorAll("th").length, 4);
    assert.equal(four.querySelector("td").textContent, "First glance");
    assert.ok(floorOf(four.querySelector("th")) >= 9);
    for (const th of four.querySelectorAll("th:not(:first-child)")) assert.equal(floorOf(th), 10);
    const heads = six.querySelectorAll("th");
    assert.equal(heads.length, 6);
    assert.ok(floorOf(heads[0]) > 0 && floorOf(heads[0]) < 1.5);
    assert.ok(floorOf(heads[1]) < 2);
    assert.ok(six.querySelector("td").classList.contains("md-nw"));
  }
});

test("tables normalise jagged rows, keep alignments, and require a valid separator row", () => {
  const { context, document, proj } = loadTableUi();
  const source = "| Left | Mid | Right |\n|:---|:---:|---:|\n| a | b |\n| 1 | 2 | 3 | 4 |\n| `x|y` | \\| | z |";
  for (const html of renderBoth(context, proj, source)) {
    document.querySelector("#view").innerHTML = html;
    const rows = [...document.querySelectorAll("#view tbody tr")];
    assert.deepEqual(rows.map(r => r.querySelectorAll("td").length), [3, 3, 3]);
    assert.equal(rows[0].querySelectorAll("td")[2].textContent, "");
    assert.equal(rows[2].querySelector("td code").textContent, "x|y");
    assert.equal(rows[2].querySelectorAll("td")[1].textContent, "|");
    const heads = document.querySelectorAll("#view th");
    assert.doesNotMatch(heads[0].getAttribute("style") || "", /text-align/);
    assert.match(heads[1].getAttribute("style") || "", /text-align:\s*center/);
    assert.match(rows[0].querySelectorAll("td")[2].getAttribute("style") || "", /text-align:\s*right/);
  }
  document.querySelector("#view").innerHTML = context.renderMd("| a | b |\n| | |\n| c | d |", proj);
  assert.equal(document.querySelectorAll("#view table").length, 0);
});

test("long paths, query URLs with entities, and math cells wrap safely without corrupting text", () => {
  const { context, document, proj } = loadTableUi();
  const file = "modules/projects/agent-help.js";
  const url = "https://example.com/search?alpha=1&beta=2&gamma=3";
  const source = `| File | URL | Formula |\n|---|---|---|\n| \`${file}\` | ${url} | $\\sum_{i=1}^n x_i = y_n$ |`;
  for (const html of renderBoth(context, proj, source)) {
    document.querySelector("#view").innerHTML = html;
    const cells = document.querySelectorAll("#view tbody td");
    assert.equal(cells[0].querySelector("code").textContent, file);
    assert.ok(cells[0].querySelectorAll("code wbr").length >= 3);
    assert.equal(cells[1].textContent, url, "HTML entities inside long URLs stay intact");
    assert.doesNotMatch(cells[1].innerHTML, /&amp<wbr>|&<wbr>/, "entities are never split by wbr");
    const math = cells[2].querySelector(".mx");
    assert.ok(math, "math span is preserved");
    assert.equal(cells[2].querySelectorAll("wbr").length, 0, "math cells skip wbr injection");
  }
});

test("Task results use a single .md-table wrapper and CSS enforces floors without width: 1%", () => {
  const { context, proj } = loadTableUi();
  const html = context.lnRenderFullMarkdown(proj, proj.lines[0], { tasks:[] }, "Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n", "", []);
  assert.match(html, /class="md-table"/);
  assert.doesNotMatch(html, /lt-tw/);

  const linesCss = require("../helpers/source.js").source("apps/web/lines/lines.css");
  const lineCss = require("../helpers/source.js").source("apps/web/lines/line.css");
  assert.match(linesCss, /:is\(\.md-table,\s*\.say-table\)\s*th::before\s*\{[^}]*width:\s*min\(var\(--md-floor,\s*0px\),\s*var\(--md-floor-cap,\s*10em\)\)/);
  assert.doesNotMatch(linesCss, /\.md-cell-(?:compact|label|text)/);
  assert.match(linesCss, /\.say-table\s*\{[^}]*--md-floor-cap:\s*8em/);
  assert.match(lineCss, /\.lt-res-md\s*>\s*\.md-table:not\(:first-child\)/);
  assert.doesNotMatch(lineCss, /\.lt-tw/);
});
