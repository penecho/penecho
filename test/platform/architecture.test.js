"use strict";
require("../helpers/safety.js");
// The shape of the project, checked on every run: docs/architecture/ARCHITECTURE.md says it in words.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), test = require("node:test");
const { ROOT, circles, listFiles, partOf, readGraph } = require("../../tooling/architecture/graph.cjs");
const { PACKAGES, MODULES, APPS, known, mayUse } = require("../../tooling/architecture/layers.cjs");
const Large = require("../../tooling/architecture/large-files.cjs");
const { files, graph, missing, outside } = readGraph(), shown = list => `\n  ${list.join("\n  ")}\n`;
const folders = kind => fs.readdirSync(path.join(ROOT, kind), { withFileTypes:true }).filter(one => one.isDirectory() && files.some(file => file.startsWith(`${kind}/${one.name}/`))).map(one => one.name).sort();

test("every import names a file that is there", () => assert.deepEqual(missing, []));

test("Task modules depend on declared ports and provider adapters never reach back into the launcher", () => {
  for (const feature of ["projects","agents","lines"]) {
    const name = `modules/${feature}/module.mjs`;
    assert.ok(graph.has(name),name);
    const dependencies = graph.get(name).map(edge=>edge.target);
    assert.deepEqual(dependencies.filter(file=>file.startsWith("modules/")),[],name);
  }
  for (const [file, edges] of graph) if (file.startsWith("modules/agents/adapters/")) {
    assert.ok(!edges.some(e=>e.target==="modules/agents/agents.js"),file);
  }
  const service = fs.readFileSync(path.join(ROOT,"modules/lines/service.js"),"utf8");
  const mixed = service.split("withParts(Service, [")[1]?.split("]);")[0] || "";
  assert.ok((mixed.match(/require\(/g) || []).length <= 37,"Extract a component with explicit inputs instead of growing the shared Service prototype.");
  for (const reader of ["sidebar", "line-view", "task-details", "run-updates", "summaries", "file-table", "shelf"]) {
    const name = "modules/lines/service/" + reader + ".js";
    assert.ok(graph.has(name), name);
    assert.ok(!mixed.includes("./service/" + reader + ".js"), name + " must have explicit inputs");
    for (const edge of graph.get(name)) {
      assert.ok(!["modules/lines/service.js", "modules/lines/service/readers.js"].includes(edge.target), name);
    }
  }
});

test("every part stands in the order of tooling/architecture/layers.cjs, and nothing else does", () => {
  for (const [kind, rows] of [["packages", [PACKAGES]], ["modules", MODULES], ["apps", APPS]]) {
    const listed = rows.flat();
    assert.equal(new Set(listed).size, listed.length, `${kind}: a part is listed twice`);
    assert.deepEqual(folders(kind), [...listed].sort(), `${kind}/ and layers.cjs name different parts`);
  }
});

// Scripts of an app that only run while it is built.
const BUILDS = new Set(["apps/mobile/canvas-runtime/assemble.js"]);
test("a part uses only what comes before it in the order", () => {
  const against = [];
  for (const [file, edges] of graph) {
    const from = partOf(file);
    if (!known(from)) continue;                                          // tests, tooling and the starting files at the top may use everything
    for (const { target, line } of edges) if (!mayUse(from, partOf(target)) && !(BUILDS.has(file) && target.startsWith("tooling/build/"))) against.push(`${file}:${line} uses ${target}`);
  }
  assert.equal(against.length, 0, `Against the order of the parts. Move the shared code up, or let an event or a service carry it:${shown(against)}`);
});

// The two groups of the mobile app that were written needing each other. Take a line out once it no longer does.
const KNOWN_CIRCLES = [
  ["apps/mobile/app/shared/fs.js", "apps/mobile/app/shared/native.js"],
  ["apps/mobile/app/shell/account.js", "apps/mobile/app/shell/app.js", "apps/mobile/app/shell/home.js", "apps/mobile/app/shell/line.js", "apps/mobile/app/shell/pages.js"],
];
test("no files need each other in a circle", () => {
  const found = circles([...graph.keys()], file => graph.get(file)?.map(one => one.target).filter(one => graph.has(one)) || []).map(group => group.join(", ")).sort();
  assert.deepEqual(found, KNOWN_CIRCLES.map(group => group.join(", ")).sort());
});

test("files stay short enough to read, and the long ones only get shorter", () => {
  const { over, lower, gone } = Large.check({ files, root:ROOT });
  assert.equal(over.length, 0, `Too long. Give a subject its own file:${shown(over.map(one => `${one.file}: ${one.now} lines, ${one.most} allowed`))}`);
  assert.deepEqual([...lower.map(one => one.file), ...gone], [], "Shorter now: node tooling/architecture/large-files.cjs --write");
});

test("the documents name files that are there", () => {
  const folder = path.join(ROOT, "docs/architecture"), wrong = [];
  for (const name of fs.readdirSync(folder, { recursive:true }).filter(one => one.endsWith(".md"))) {
    const file = path.join(folder, name), text = fs.readFileSync(file, "utf8");
    for (const [, target] of text.matchAll(/\]\((?!https?:|#)([^)#\s]+)[^)]*\)/g)) if (!fs.existsSync(path.resolve(path.dirname(file), target))) wrong.push(`${name} → ${target}`);
    for (const [, target] of text.matchAll(/`((?:apps|modules|packages|plugins|tooling|test|docs|public|integrations|skills)\/[\w./-]*[\w/-])`/g)) if (!/^public\/build/.test(target) && !fs.existsSync(path.join(ROOT, target))) wrong.push(`${name} → ${target}`);
  }
  assert.deepEqual(wrong, []);
});

test("nothing imports a package that package.json does not name", () => {
  const { dependencies = {}, devDependencies = {}, optionalDependencies = {} } = require("../../package.json"), named = new Set(Object.keys({ ...dependencies, ...devDependencies, ...optionalDependencies })), own = require("node:module").builtinModules, wrong = new Set();
  for (const [file, names] of outside) {
    if (/^(?:test|apps\/(?:mobile|web|desktop\/packaging))\//.test(file)) continue;   // the mobile app and the desktop packaging name their own
    for (const to of names) {
      if (to.startsWith("node:") || to.startsWith("#") || path.isAbsolute(to)) continue;
      const name = to.split("/").slice(0, to.startsWith("@") ? 2 : 1).join("/");
      if (!named.has(name) && !own.includes(name) && name !== "electron") wrong.add(`${file} → ${name}`);
    }
  }
  assert.deepEqual([...wrong], []);
});
