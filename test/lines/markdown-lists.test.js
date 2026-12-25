"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const ROOT = path.join(__dirname, "../..");

function loadMarkdownUi() {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[], files:[], pictures:[] };
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    setTimeout, clearTimeout,
    addEventListener:() => {}, removeEventListener:() => {},
    ACT:{}, LINE_STATUS, HOSTED:false, EMBED:false,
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
    lineOfDoc:() => null,
    statusDots:() => "",
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/markdown.js"), context, { filename:"markdown.js" });
  return { document, proj, context };
}

const directChildren = (el, tag) => [...el.children].filter(child => child.tagName === tag);
const ownText = li => [...li.childNodes]
  .filter(n => n.nodeType === 3 || (n.nodeType === 1 && n.tagName !== "UL" && n.tagName !== "OL"))
  .map(n => n.textContent)
  .join("")
  .trim();

test("ordered list with 3-space indented unordered sub-bullets nests bullets under each numbered item", () => {
  const { context, document, proj } = loadMarkdownUi();
  const md = [
    "1. **PE-2656 - Fix Bot scheduled task confirmation failure**",
    "   - Status: In progress (`Work 3`), implementing native Bot task monitoring.",
    "2. **PE-2646 - Display and handle Waiting for me items in Bot chat**",
    "   - Status: In progress (`Work 2`), implementing main feature and dismiss button.",
  ].join("\n");

  for (const html of [context.wordsMd(md, proj), context.renderMd(md, proj)]) {
    document.querySelector("#view").innerHTML = html;
    const ols = document.querySelectorAll("#view ol");
    assert.equal(ols.length, 1, "one outer ordered list");
    const topItems = directChildren(ols[0], "LI");
    assert.equal(topItems.length, 2, "two top-level numbered items, not four");
    assert.equal(ownText(topItems[0]), "PE-2656 - Fix Bot scheduled task confirmation failure");
    assert.equal(ownText(topItems[1]), "PE-2646 - Display and handle Waiting for me items in Bot chat");

    const sub1 = directChildren(topItems[0], "UL");
    const sub2 = directChildren(topItems[1], "UL");
    assert.equal(sub1.length, 1);
    assert.equal(sub2.length, 1);
    assert.deepEqual(directChildren(sub1[0], "LI").map(ownText), [
      "Status: In progress (Work 3), implementing native Bot task monitoring.",
    ]);
    assert.deepEqual(directChildren(sub2[0], "LI").map(ownText), [
      "Status: In progress (Work 2), implementing main feature and dismiss button.",
    ]);
  }
});

test("ordered list with 2-space indented unordered sub-bullets nests multiple bullets cleanly", () => {
  const { context, document, proj } = loadMarkdownUi();
  const md = [
    "1. First numbered item",
    "  - Sub-bullet A",
    "  - Sub-bullet B",
    "2. Second numbered item",
    "  - Sub-bullet C",
  ].join("\n");

  document.querySelector("#view").innerHTML = context.wordsMd(md, proj);
  const ol = document.querySelector("#view > ol");
  assert.ok(ol);
  const topItems = directChildren(ol, "LI");
  assert.equal(topItems.length, 2);
  assert.equal(ownText(topItems[0]), "First numbered item");
  assert.equal(ownText(topItems[1]), "Second numbered item");

  const firstSub = directChildren(topItems[0], "UL")[0];
  const secondSub = directChildren(topItems[1], "UL")[0];
  assert.deepEqual(directChildren(firstSub, "LI").map(ownText), ["Sub-bullet A", "Sub-bullet B"]);
  assert.deepEqual(directChildren(secondSub, "LI").map(ownText), ["Sub-bullet C"]);
});

test("nested ordered lists inside unordered lists, multi-level indentation, and tab indentation", () => {
  const { context, document, proj } = loadMarkdownUi();
  const md = [
    "- Phase 1",
    "  3. Prepare migration",
    "     - Check backups",
    "       1. Verify snapshot",
    "  4. Run migration",
    "- Phase 2",
    "\t- Tab-indented child",
  ].join("\n");

  document.querySelector("#view").innerHTML = context.wordsMd(md, proj);
  const rootUl = document.querySelector("#view > ul");
  assert.ok(rootUl);
  const phases = directChildren(rootUl, "LI");
  assert.equal(phases.length, 2);
  assert.equal(ownText(phases[0]), "Phase 1");
  assert.equal(ownText(phases[1]), "Phase 2");

  const nestedOl = directChildren(phases[0], "OL")[0];
  assert.ok(nestedOl);
  assert.equal(nestedOl.getAttribute("start"), "3");
  const steps = directChildren(nestedOl, "LI");
  assert.equal(steps.length, 2);
  assert.equal(ownText(steps[0]), "Prepare migration");
  assert.equal(ownText(steps[1]), "Run migration");

  const level3Ul = directChildren(steps[0], "UL")[0];
  const level3Li = directChildren(level3Ul, "LI")[0];
  assert.equal(ownText(level3Li), "Check backups");

  const level4Ol = directChildren(level3Li, "OL")[0];
  assert.deepEqual(directChildren(level4Ol, "LI").map(ownText), ["Verify snapshot"]);

  const phase2Ul = directChildren(phases[1], "UL")[0];
  assert.deepEqual(directChildren(phase2Ul, "LI").map(ownText), ["Tab-indented child"]);
});

test("top-level list type switches stay separate lists with or without blank lines", () => {
  const { context, document, proj } = loadMarkdownUi();
  const tight = [
    "1. Ordered one",
    "   - Nested bullet",
    "- Separate unordered one",
    "- Separate unordered two",
  ].join("\n");
  const loose = [
    "1. Ordered one",
    "   - Nested bullet",
    "",
    "- Separate unordered one",
    "- Separate unordered two",
  ].join("\n");

  for (const md of [tight, loose]) {
    document.querySelector("#view").innerHTML = context.wordsMd(md, proj);
    const children = [...document.querySelector("#view").children];
    assert.deepEqual(children.map(el => el.tagName), ["OL", "UL"]);
    assert.equal(directChildren(children[0], "LI").length, 1);
    assert.equal(directChildren(directChildren(children[0], "LI")[0], "UL").length, 1);
    assert.equal(directChildren(children[1], "LI").length, 2);
  }
});

test("loose ordered lists with nested bullets stay one numbered list, and bold labels do not flatten into md-defs", () => {
  const { context, document, proj } = loadMarkdownUi();
  const md = [
    "1. **PE-2656:** Fix scheduled task",
    "   - **Status:** In progress",
    "",
    "2. **PE-2646:** Waiting for me items",
    "   - **Status:** In progress",
  ].join("\n");

  document.querySelector("#view").innerHTML = context.wordsMd(md, proj);
  assert.equal(document.querySelectorAll("#view dl.md-defs").length, 0, "ordered nested list does not collapse to md-defs");
  const ol = document.querySelector("#view > ol");
  assert.ok(ol);
  assert.equal(directChildren(ol, "LI").length, 2);

  // Flat unordered key/value lists still render as md-defs.
  const flatDefs = "- **Owner:** Alice\n- **Status:** Done";
  document.querySelector("#view").innerHTML = context.wordsMd(flatDefs, proj);
  assert.equal(document.querySelectorAll("#view dl.md-defs > div").length, 2);
});

test("nested task checklists keep parent numbering and preserve sequential task indices", () => {
  const { context, document, proj } = loadMarkdownUi();
  const md = [
    "1. Release steps",
    "   - [x] Run tests",
    "   - [ ] Ship build",
    "2. Post-release",
    "   - [ ] Monitor errors",
  ].join("\n");

  document.querySelector("#view").innerHTML = context.wordsMd(md, proj, { interactive:true });
  const ol = document.querySelector("#view > ol");
  assert.ok(ol);
  assert.ok(!ol.classList.contains("tasks"), "parent ordered list retains numbering");
  const topItems = directChildren(ol, "LI");
  assert.equal(topItems.length, 2);
  const subLists = [...ol.querySelectorAll("ul.md-list.tasks")];
  assert.equal(subLists.length, 2);
  const checks = [...ol.querySelectorAll('input[type="checkbox"]')];
  assert.deepEqual(checks.map(c => c.getAttribute("data-task-index")), ["0", "1", "2"]);
  assert.deepEqual(checks.map(c => c.hasAttribute("checked")), [true, false, false]);
});

test("standard flat ordered and unordered lists continue to work without regressions", () => {
  const { context, document, proj } = loadMarkdownUi();
  const md = [
    "3. Third",
    "4. Fourth",
    "",
    "- Alpha",
    "- Beta",
  ].join("\n");

  document.querySelector("#view").innerHTML = context.wordsMd(md, proj);
  const [ol, ul] = document.querySelector("#view").children;
  assert.equal(ol.tagName, "OL");
  assert.equal(ol.getAttribute("start"), "3");
  assert.deepEqual(directChildren(ol, "LI").map(ownText), ["Third", "Fourth"]);
  assert.equal(ul.tagName, "UL");
  assert.deepEqual(directChildren(ul, "LI").map(ownText), ["Alpha", "Beta"]);
});

test("CSS defines explicit marker styles and spacing for nested markdown lists", () => {
  const linesCss = require("../helpers/source.js").source("apps/web/lines/lines.css");
  const lineCss = require("../helpers/source.js").source("apps/web/lines/line.css");
  assert.match(linesCss, /ol\.md-list:not\(\.tasks\)\s*\{\s*list-style-type:\s*decimal;/);
  assert.match(linesCss, /ul\.md-list:not\(\.tasks\)\s*\{\s*list-style-type:\s*disc;/);
  assert.match(linesCss, /\.md-list ul\.md-list:not\(\.tasks\)\s*\{\s*list-style-type:\s*circle;/);
  assert.match(lineCss, /\.md-words \.md-list \.md-list\s*\{/);
});
