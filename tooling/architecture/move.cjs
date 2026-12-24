#!/usr/bin/env node
"use strict";
// Converts a checkout from the old layout (up to 1.5.2) to the new one: moves every file moved.cjs names, and rewrites what
// points at them: requires and imports, paths built from __dirname or a root folder, and paths written in text.
//   node tooling/architecture/move.cjs [--root <checkout>] [--dry]
// Running it on a branch that was started before the move makes that branch comparable with, and mergeable into, the new layout.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { built, replaced, to } = require("./moved.cjs");

const argv = process.argv.slice(2), at = argv.indexOf("--root"), ROOT = path.resolve(at >= 0 ? argv[at + 1] : path.join(__dirname, "../..")), DRY = argv.includes("--dry");
const git = (...args) => execFileSync("git", args, { cwd:ROOT, encoding:"utf8", maxBuffer:1 << 28 });
const files = git("ls-files", "-z").split("\0").filter(file => file && fs.existsSync(path.join(ROOT, file)));
const known = new Set(files), moved = new Map(files.map(file => [file, to(file)]).filter(([from, into]) => from !== into));
if (!moved.size) { console.log("Nothing to move: this checkout already has the new layout."); process.exit(0); }
const taken = new Map();
for (const file of files) { const into = to(file); if (taken.has(into)) throw new Error(`${file} and ${taken.get(into)} would both become ${into}.`); taken.set(into, file); }

// A folder has one new place when everything in it keeps its shape. "split" folders have none, and need a person.
const folders = new Map();
for (const file of files) {
  const into = to(file);
  for (let folder = path.posix.dirname(file); folder !== "."; folder = path.posix.dirname(folder)) {
    const rest = file.slice(folder.length), target = into.endsWith(rest) ? into.slice(0, -rest.length) : "";
    if (!folders.has(folder)) folders.set(folder, target); else if (folders.get(folder) !== target) folders.set(folder, "");
  }
}
// Folders whose files went to several places, but where code that builds a name means these files.
const mostly = new Map([["public/lines", "apps/web/lines"], ["scripts", "tooling/verify"]]);
// Folders that are still there, with less in them.
const remain = new Set(["public", "test", "docs"]);

const posix = value => value.split(path.sep).join("/");
const extensions = ["", ".js", ".mjs", ".cjs", ".json", "/index.js"];
const relative = (fromFolder, target) => { const value = path.posix.relative(fromFolder, target) || "."; return value.startsWith(".") ? value : `./${value}`; };
const report = [];

// The new path for an old one (a file, a file without its extension, or a whole folder), or null.
function place(old) {
  const clean = old.replace(/\/+$/, "");
  if (moved.has(clean)) return moved.get(clean);
  if (known.has(clean)) return clean;
  for (const ext of [".js", ".mjs", ".cjs"]) if (moved.has(clean + ext)) return moved.get(clean + ext).slice(0, -ext.length);
  if (folders.get(clean)) return folders.get(clean);
  return remain.has(clean) ? clean : null;
}

// Old paths written in words: comments, messages, code in strings, lists of files.
const WRITTEN = /(?<![\w@$-])((?:\.{1,2}\/)*)((?:src|desktop|tools|scripts|test|public|spec|testcase)\/[\w@+*{},.-]+(?:\/[\w@+*{},.-]+)*)(\/?)/g;
function rewriteText(text, oldFile) {
  const oldFolder = path.posix.dirname(oldFile), newFolder = path.posix.dirname(to(oldFile));
  return text.replace(WRITTEN, (whole, up, written, slash, offset) => {
    const before = text.slice(Math.max(0, offset - 40), offset);
    if (/(?:https?:\/\/|penecho-cloud\/|penecho_cloud\/|node_modules\/)[^\s"'`]*$/.test(before)) return whole;
    const tail = /[.,]+$/.exec(written)?.[0] || "", clean = tail ? written.slice(0, -tail.length) : written;
    if (up) {
      const resolved = path.posix.normalize(path.posix.join(oldFolder, up, clean));
      const target = !resolved.startsWith("..") && place(resolved);
      if (target && (moved.has(oldFile) || target !== resolved)) return relative(newFolder, target) + tail + slash;
    }
    const target = place(clean);
    return target && target !== clean ? up + target + tail + slash : whole;
  });
}

function rewriteCode(text, oldFile) {
  const oldFolder = path.posix.dirname(oldFile), newFolder = path.posix.dirname(to(oldFile)), hasMoved = moved.has(oldFile);
  const source = ts.createSourceFile(oldFile, text, ts.ScriptTarget.Latest, true, oldFile.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const edits = [], done = new Set();
  const isText = node => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
  const put = (node, value) => { edits.push([node.getStart(source) + 1, node.getEnd() - 1, value]); done.add(node); };
  const line = node => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  // require("../x"), import "../x", require.resolve("../x"), new URL("../x", import.meta.url)
  function module(node) {
    if (!node || !isText(node) || !/^\.{1,2}(?:\/|$)/.test(node.text)) return;
    const resolved = path.posix.normalize(path.posix.join(oldFolder, node.text)), hit = extensions.map(ext => resolved + ext).find(name => known.has(name));
    if (!hit) { const folder = folders.get(resolved.replace(/\/$/, "")); if (folder) return put(node, relative(newFolder, folder) + (node.text.endsWith("/") ? "/" : "")); if (hasMoved && !oldFile.startsWith("test/")) report.push(`${oldFile}:${line(node)} cannot find ${node.text}`); return; }
    const suffix = hit.slice(resolved.length), target = to(hit);
    put(node, relative(newFolder, suffix && target.endsWith(suffix) ? target.slice(0, -suffix.length) : target));
  }

  // path.join(__dirname, "..", "x", name): the constant start is one place on disk.
  function join(node) {
    const args = node.arguments, fromHere = args.length && ts.isIdentifier(args[0]) && args[0].text === "__dirname" || args.length && args[0].getText(source) === "import.meta.dirname";
    let first = fromHere ? 1 : 0;
    while (!fromHere && first < args.length && !isText(args[first])) first++;
    const parts = [];
    let last = first;
    while (last < args.length && isText(args[last])) parts.push(args[last++]);
    const open = last < args.length && ts.isTemplateExpression(args[last]) ? args[last] : null, head = open ? open.head.text : "";
    if (!parts.length && !open) return;
    const cut = head.lastIndexOf("/"), prefix = cut >= 0 ? head.slice(0, cut) : "";
    const written = [...parts.map(part => part.text), ...(prefix ? [prefix] : [])].join("/");
    if (!written || /^[a-z]+:/.test(written)) return;
    const old = path.posix.normalize(fromHere ? path.posix.join(oldFolder, written) : written);
    if (!fromHere && (old.startsWith("..") || path.posix.isAbsolute(old))) return;
    const dynamic = last < args.length;
    let target = old === "." ? "." : place(old);
    if (!target && dynamic && mostly.has(old)) { target = mostly.get(old); report.push(`${oldFile}:${line(node)} "${old}" plus a name was taken as ${target}`); }
    if (!target) {
      if (fromHere && hasMoved && !old.startsWith("..")) target = old;   // Not a tracked file (an output folder, node_modules): the same place from the root.
      else if (fromHere && hasMoved) target = old;
      else { if ([...folders.keys()].includes(old) && folders.get(old) === "") report.push(`${oldFile}:${line(node)} "${old}" went to several places`); return; }
    }
    if (!fromHere && target === old) { for (const part of parts) done.add(part); return; }
    if (fromHere && target === old && !hasMoved) { for (const part of parts) done.add(part); return; }
    const value = fromHere ? path.posix.relative(newFolder, target) || "." : target;
    if (open && prefix) edits.push([open.head.getStart(source) + 1, open.head.getStart(source) + 1 + cut, parts.length ? "" : value]);
    if (parts.length) {
      edits.push([parts[0].getStart(source) + 1, parts[0].getEnd() - 1, value]);
      if (parts.length > 1) edits.push([parts[0].getEnd(), parts.at(-1).getEnd(), ""]);
      if (open && prefix && head[cut] === "/") edits.push([open.head.getStart(source) + 1 + cut, open.head.getStart(source) + 2 + cut, ""]);
    }
    for (const part of parts) done.add(part);
    if (open) done.add(open.head);
  }

  const visit = node => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) module(node.moduleSpecifier);
    else if (ts.isCallExpression(node)) {
      const callee = node.expression, name = callee.getText(source);
      if (callee.kind === ts.SyntaxKind.ImportKeyword || /^(?:require|require\.resolve|requireHere|req|nodeRequire|import\.meta\.resolve)$/.test(name)) module(node.arguments[0]);
      else if (/^(?:path|Path|nodePath|p)\.(?:join|resolve)$|^(?:path\.posix\.)?join$|^resolve$|^resolvePath$/.test(name)) join(node);
    } else if (ts.isNewExpression(node) && node.expression.getText(source) === "URL" && node.arguments?.[1]?.getText(source) === "import.meta.url") module(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(source);
  edits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  // What the syntax did not settle is read as written words, between the exact edits.
  let out = "", from = 0;
  for (const [start, end, value] of edits) { if (start < from) throw new Error(`${oldFile}: overlapping edits at ${start}`); out += rewriteText(text.slice(from, start), oldFile) + value; from = end; }
  return out + rewriteText(text.slice(from), oldFile);
}

const TEXT = /\.(?:md|json|yml|yaml|html|css|sh|ps1|py|cmd|txt|rb|toml|swift|ts)$|^\.(?:npmignore|gitignore|gitattributes)$/, CODE = /\.(?:js|mjs|cjs)$/;
// Words about the past, and files that belong to somebody else, stay as they were written.
const KEEP = /^(?:CHANGELOG\.md|package-lock\.json|docs\/(?:design|releases?|verification|architecture)\/|integrations\/|public\/(?:vendor|examples|media)\/|public\/(?:app|lines\/(?:bundle|head-bundle|meetcue-map))\.js$|public\/lines\/bundle\.css$|test\/fixtures\/|tooling\/architecture\/)|\/vendor\/|(?:^|\/)examples\/(?:app|deck|class)\/|package-lock\.json$/;
let changed = 0;
const written = new Map();
for (const file of files) {
  if (KEEP.test(file) || !(CODE.test(file) || TEXT.test(path.posix.basename(file)))) continue;
  const text = fs.readFileSync(path.join(ROOT, file), "utf8"), next = CODE.test(file) ? rewriteCode(text, file) : rewriteText(text, file);
  if (next !== text) { written.set(file, next); changed++; }
}
console.log(`${moved.size} files move, ${changed} files are rewritten.`);
if (report.length) console.log(`\nLook at these by hand (${report.length}):\n${report.join("\n")}`);
if (DRY) process.exit(0);
for (const [file, text] of written) fs.writeFileSync(path.join(ROOT, file), text);
for (const [from, into] of moved) {
  if (Object.hasOwn(built, from) || Object.hasOwn(replaced, from)) { fs.rmSync(path.join(ROOT, from)); continue; }   // Built, or done by another file, from now on.
  fs.mkdirSync(path.dirname(path.join(ROOT, into)), { recursive:true });
  fs.renameSync(path.join(ROOT, from), path.join(ROOT, into));
}
for (const folder of [...folders.keys()].sort((a, b) => b.length - a.length)) try { fs.rmdirSync(path.join(ROOT, folder)); } catch { /* Something else still lives there. */ }
git("add", "-A", "--", ...new Set([...moved.values()].map(file => file.split("/")[0])), ...new Set([...moved.keys(), ...written.keys()].map(file => file.split("/")[0]).filter(name => fs.existsSync(path.join(ROOT, name)))));
try { git("add", "-u"); } catch { /* Nothing more. */ }
fs.mkdirSync(path.join(ROOT, "docs/architecture"), { recursive:true });
fs.writeFileSync(path.join(ROOT, "docs/architecture/moved-files.json"), `${JSON.stringify(Object.fromEntries([...moved].sort()), null, 1)}\n`);
