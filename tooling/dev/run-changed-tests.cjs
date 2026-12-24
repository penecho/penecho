#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const CODE_TOP_LEVEL = new Set(["cli.js", "server.js", "package.json", "forge.config.js"]);
const CODE_DIRS = ["apps/", "modules/", "packages/", "plugins/", "public/", "tooling/", "test/"];
const CODE_EXT = /\.(?:[cm]?js|json|css|html|ps1)$/i;
const GENERIC_STEMS = new Set([
  "main", "index", "http", "state", "store", "format", "utils", "util",
  "config", "client", "server", "app", "core", "pages", "line", "lines",
  "start", "share", "files", "find", "make", "desk", "cloud", "style",
  "runtime", "protocol", "service", "settings", "menu", "window",
]);

function normalizeRel(filePath, rootDir = ROOT) {
  if (!filePath) return "";
  const raw = path.isAbsolute(filePath) ? path.relative(rootDir, filePath) : filePath;
  return raw.replace(/\\/g, "/").replace(/^\.\//, "");
}

function isRelevantPath(rel) {
  if (!rel || rel.startsWith("..")) return false;
  if (CODE_TOP_LEVEL.has(rel)) return true;
  if (!CODE_DIRS.some(prefix => rel.startsWith(prefix))) return false;
  if (rel.startsWith("modules/workflows/workflows/") && rel.endsWith(".md")) return true;
  return CODE_EXT.test(rel);
}

function listTestFiles(rootDir = ROOT) {
  const testDir = path.join(rootDir, "test");
  if (!fs.existsSync(testDir)) return [];
  return fs.readdirSync(testDir, { recursive:true })
    .map(name => `test/${name.split(path.sep).join("/")}`)
    .filter(name => /\.test\.m?js$/.test(name) && !/^test\/(?:helpers|fixtures)\//.test(name))
    .sort();
}

function escapeRe(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPathMatchers(rel) {
  const noExt = rel.replace(/\.(?:[cm]?js)$/i, "");
  const patterns = [];
  const addBounded = needle => {
    patterns.push(new RegExp(`(?:^|["'\`/\\\\(])${escapeRe(needle)}(?:["'\`)]|$)`));
  };
  addBounded(rel);
  if (noExt !== rel) addBounded(noExt);

  // Also match a page file when a test uses a helper like read("personal.js") rooted at its folder.
  const folder = ["apps/web/lines/", "apps/web/canvas/app/", "apps/web/canvas/kit/", "packages/shared/"].find(dir => rel.startsWith(dir));
  if (folder) {
    const dirRe = new RegExp(escapeRe(folder.slice(0, -1)).split("/").join("[\\\\/]"));
    const fileRe = new RegExp(`["'\`]${escapeRe(rel.slice(folder.length))}["'\`]`);
    patterns.push({ test: src => dirRe.test(src) && fileRe.test(src) });
  }
  return patterns;
}

function selectTestsForFiles(changedFiles, { rootDir = ROOT, testFiles } = {}) {
  const allTests = testFiles ? [...testFiles].sort() : listTestFiles(rootDir);
  const existingTests = new Set(allTests);
  const testContents = new Map();
  const readTest = rel => {
    if (!testContents.has(rel)) {
      try {
        testContents.set(rel, fs.readFileSync(path.join(rootDir, rel), "utf8"));
      } catch {
        testContents.set(rel, "");
      }
    }
    return testContents.get(rel);
  };

  const selected = new Set();

  for (const raw of changedFiles || []) {
    const rel = normalizeRel(raw, rootDir);
    if (!isRelevantPath(rel)) continue;

    // Any runtime file can add a recurring job, including a new module.
    if (/^(?:apps|modules|packages|plugins)\/.*\.[cm]?js$|^(?:cli|server)\.js$/.test(rel)
        && existingTests.has("test/platform/recurring-work.test.js")
        && (readTest("test/platform/recurring-work.test.js").includes(JSON.stringify(rel)) || /\bsetInterval\s*\(/.test(readTest(rel)))) {
      selected.add("test/platform/recurring-work.test.js");
    }

    // 1. Directly changed test file.
    if (/^test\/.+\.test\.m?js$/.test(rel)) {
      if (existingTests.has(rel)) selected.add(rel);
      continue;
    }

    // 2. Test helpers & fixtures.
    if (rel === "test/helpers/safety.js" || rel === "test/helpers/dom.js") {
      if (existingTests.has("test/platform/test-safety.test.js")) selected.add("test/platform/test-safety.test.js");
      continue;
    }
    if (rel.startsWith("test/helpers/") || rel.startsWith("test/fixtures/")) {
      const sub = rel.slice("test/".length);
      const re = new RegExp(`(?:^|["'\`/\\\\.])${escapeRe(sub)}(?:["'\`]|$)`);
      for (const testRel of allTests) {
        if (re.test(readTest(testRel))) selected.add(testRel);
      }
      continue;
    }

    // 3. Workflow markdown files.
    if (rel.startsWith("modules/workflows/workflows/")) {
      for (const candidate of ["test/workflows/workflows-format.test.js", "test/workflows/workflows-run.test.js"]) {
        if (existingTests.has(candidate)) selected.add(candidate);
      }
      continue;
    }

    // 4. Direct source/path reference match inside test files.
    const matchers = buildPathMatchers(rel);
    let directHits = 0;
    for (const testRel of allTests) {
      const src = readTest(testRel);
      if (matchers.some(re => re.test(src))) {
        selected.add(testRel);
        directHits++;
      }
    }

    // 5. Stem match fallback for distinctive filenames (e.g. tooling/dev/run-changed-tests.cjs -> test/platform/run-changed-tests.test.js).
    const stem = path.basename(rel).replace(/\.(?:[cm]?js|css|html|json)$/i, "");
    if (directHits === 0 && stem.length >= 6 && !GENERIC_STEMS.has(stem)) {
      for (const testRel of allTests) {
        const testStem = path.basename(testRel).replace(/\.test\.m?js$/, "");
        if (testStem === stem || testStem.startsWith(`${stem}-`) || testStem.endsWith(`-${stem}`)) {
          selected.add(testRel);
        }
      }
    }
  }

  return [...selected].sort();
}

function getGitChangedFiles({ rootDir = ROOT, base = "" } = {}) {
  const files = new Set();
  const runGit = args => {
    try {
      return execFileSync("git", args, { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return "";
    }
  };
  const scope = ["--", "cli.js", "server.js", "package.json", "forge.config.js", ...CODE_DIRS.map(dir => dir.slice(0, -1)).filter(dir => fs.existsSync(path.join(rootDir, dir)))];
  if (base) {
    for (const line of runGit(["diff", "--name-only", `${base}...HEAD`, ...scope]).split(/\r?\n/)) {
      if (line.trim()) files.add(line.trim());
    }
  }
  for (const line of runGit(["status", "--porcelain", "--untracked-files=all", ...scope]).split(/\r?\n/)) {
    if (!line || line.length < 4) continue;
    let entry = line.slice(3).trim();
    const arrow = entry.indexOf(" -> ");
    if (arrow >= 0) entry = entry.slice(arrow + 4).trim();
    if (entry.startsWith('"') && entry.endsWith('"')) entry = entry.slice(1, -1);
    if (entry) files.add(entry);
  }
  return [...files].sort();
}

function parseArgs(argv) {
  const opts = { list: false, base: "", help: false, files: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--list" || arg === "--dry-run") opts.list = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--base" && i + 1 < argv.length) opts.base = argv[++i];
    else if (arg.startsWith("--base=")) opts.base = arg.slice("--base=".length);
    else if (arg === "--") { opts.files.push(...argv.slice(i + 1)); break; }
    else if (!arg.startsWith("-")) opts.files.push(arg);
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log("Usage: node tooling/dev/run-changed-tests.cjs [--list] [--base <ref>] [file ...]");
    return 0;
  }
  const changed = opts.files.length > 0 ? opts.files : getGitChangedFiles({ rootDir: ROOT, base: opts.base });
  const selected = selectTestsForFiles(changed, { rootDir: ROOT });

  if (opts.list) {
    if (selected.length > 0) console.log(selected.join("\n"));
    return 0;
  }
  if (selected.length === 0) {
    console.log("No matching test files for changed paths (skipping full suite).");
    return 0;
  }
  // A test that runs this tool and is itself chosen would start the next run, and that one the next, until the computer stops.
  // One run inside a run is what the tool's own test does; a third never is.
  const depth = Number(process.env.PENECHO_CHANGED_TESTS) || 0;
  if (depth >= 2) {
    console.error("The changed-files tests are already running; a test in them asked for the same again.");
    return 1;
  }
  console.log(`Running ${selected.length} targeted test file(s): ${selected.join(" ")}`);
  const res = spawnSync(process.execPath, ["--test", ...selected], { cwd: ROOT, stdio: "inherit", env: { ...process.env, PENECHO_CHANGED_TESTS: String(depth + 1) } });
  return typeof res.status === "number" ? res.status : 1;
}

module.exports = { selectTestsForFiles, getGitChangedFiles, parseArgs, normalizeRel };

if (require.main === module) {
  process.exit(main());
}
