"use strict";
// Reads the project's imports with a real parser: who needs whom, what cannot be found, and where there are circles.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../.."), CODE = /\.(?:js|mjs|cjs|ts)$/;
// Generated, foreign or sample code is not part of the design.
const FOREIGN = /(?:^|\/)vendor\/|\/examples\/(?:app|deck|class)\/|^public\/|^apps\/mobile\/(?:web|ios|android)\/|\/node_modules\//;

function listFiles(root = ROOT) {
  return execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd:root, encoding:"utf8", maxBuffer:1 << 28 }).split("\0")
    .filter(file => CODE.test(file) && !FOREIGN.test(file) && /^(?:apps|modules|packages|plugins|tooling|test|[^/]+$)/.test(file) && fs.existsSync(path.join(root, file)));
}

function importsOf(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS), found = [];
  const add = (node, lazy) => { if (node && ts.isStringLiteralLike(node)) found.push({ to:node.text, lazy, line:source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 }); };
  const visit = (node, inside) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier, false);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || /^(?:require|require\.resolve)$/.test(node.expression.getText(source)))) add(node.arguments[0], inside || node.expression.kind === ts.SyntaxKind.ImportKeyword);
    ts.forEachChild(node, child => visit(child, inside || ts.isFunctionLike(node)));
  };
  visit(source, false);
  return found;
}

function resolveImport(from, spec, root = ROOT) {
  if (/^apps\/mobile\/canvas-runtime\//.test(from) && /^\.\.\/(?!\.\.)/.test(spec)) spec = `../app/${spec.slice(3)}`;   // Put beside app/ when the mobile app is assembled.
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  for (const name of [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.ts`, `${base}.json`, `${base}/index.js`, `${base}/index.mjs`]) {
    try { if (fs.statSync(path.join(root, name)).isFile()) return name; } catch { /* Try the next one. */ }
  }
  return null;
}

// A plugin finds the kit by its name, wherever PenEcho is installed (packages/plugin-sdk/sandbox.mjs).
const KIT = "@penecho/plugin-sdk";
function readGraph(root = ROOT) {
  const files = listFiles(root), graph = new Map(), missing = [], outside = new Map();
  for (const file of files) {
    const edges = [];
    for (const one of importsOf(file, fs.readFileSync(path.join(root, file), "utf8"))) {
      if (one.to === KIT && file.startsWith("plugins/")) { edges.push({ ...one, target:"packages/plugin-sdk/index.mjs" }); continue; }
      if (!one.to.startsWith(".")) { if (!outside.has(file)) outside.set(file, new Set()); outside.get(file).add(one.to); continue; }
      const target = resolveImport(file, one.to, root);
      if (target) edges.push({ ...one, target }); else missing.push(`${file}:${one.line} ${one.to}`);
    }
    graph.set(file, edges);
  }
  return { files, graph, missing, outside };
}

// The part of the project a file belongs to: "modules/canvas", "packages/kernel", "apps/server".
// The two starting files at the top are doors of the apps behind them.
const DOORS = { "cli.js":"apps/cli", "server.js":"apps/server" };
const partOf = file => { const names = file.split("/"); return names.length === 1 ? DOORS[file] || file : /^(?:apps|modules|packages|plugins)$/.test(names[0]) ? names.slice(0, 2).join("/") : names[0]; };

// Groups that need each other in a circle (Tarjan). next(node) gives what a node needs.
function circles(nodes, next) {
  const index = new Map(), low = new Map(), stack = [], on = new Set(), found = [];
  let count = 0;
  const visit = node => {
    index.set(node, count); low.set(node, count++); stack.push(node); on.add(node);
    for (const other of next(node)) {
      if (!index.has(other)) { visit(other); low.set(node, Math.min(low.get(node), low.get(other))); }
      else if (on.has(other)) low.set(node, Math.min(low.get(node), index.get(other)));
    }
    if (low.get(node) === index.get(node)) { const group = []; let one; do { one = stack.pop(); on.delete(one); group.push(one); } while (one !== node); if (group.length > 1) found.push(group.sort()); }
  };
  for (const node of nodes) if (!index.has(node)) visit(node);
  return found;
}

module.exports = { ROOT, listFiles, importsOf, resolveImport, readGraph, partOf, circles };

if (require.main === module) {
  const { files, graph, missing } = readGraph(), parts = new Map();
  for (const [file, edges] of graph) for (const { target, line } of edges) { const from = partOf(file), into = partOf(target); if (from !== into && !/^(?:test|tooling)$/.test(from)) { const key = `${from} → ${into}`; if (!parts.has(key)) parts.set(key, []); parts.get(key).push(`${path.basename(file)}:${line}→${path.basename(target)}`); } }
  const nodes = [...new Set([...parts.keys()].flatMap(key => key.split(" → ")))], next = node => [...parts.keys()].filter(key => key.startsWith(`${node} → `)).map(key => key.split(" → ")[1]);
  console.log(`${files.length} files, ${[...graph.values()].reduce((sum, edges) => sum + edges.length, 0)} imports, ${missing.length} not found`);
  for (const one of missing) console.log(`  ${one}`);
  console.log("circles between parts:", circles(nodes, next).map(group => group.join(", ")).join(" | ") || "none");
  const product = files.filter(file => !/^(?:test|tooling)\//.test(file)), inside = new Set(product);
  console.log("circles between files:", circles(product, file => graph.get(file).map(edge => edge.target).filter(target => inside.has(target))).map(group => group.join(", ")).join(" | ") || "none");
  if (process.argv.includes("--parts")) for (const [key, value] of [...parts].sort()) console.log(`${key} (${value.length}) ${value.slice(0, 6).join(" ")}`);
}
