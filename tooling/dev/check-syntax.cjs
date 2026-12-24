#!/usr/bin/env node
"use strict";
// Says whether every script of the project can be read as JavaScript. One process for all of them: about a second.
//   npm run check:syntax              everything
//   npm run check:syntax -- <file …>  only these
const fs = require("node:fs"), path = require("node:path"), { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const OURS = /^(?:(?:apps|modules|packages|tooling|test|skills|src)\/.+|[^/]+)\.[cm]?js$/, NOT_OURS = /(?:^|\/)(?:vendor|node_modules)\//;

async function check(files) {
  const esbuild = require("esbuild"), broken = [];
  let next = 0;
  await Promise.all(Array.from({ length:8 }, async () => {
    while (next < files.length) {
      const file = files[next++], text = fs.readFileSync(path.join(ROOT, file), "utf8");
      try { await esbuild.transform(text, { loader:"js", logLevel:"silent", sourcefile:file }); }
      catch (error) { for (const { text:why, location } of error.errors || [{ text:error.message }]) broken.push(`${file}:${location?.line ?? 1}: ${why}`); }
    }
  }));
  return broken;
}

function everyScript() {
  const listed = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd:ROOT, encoding:"utf8", maxBuffer:1 << 26 });
  return listed.split("\0").filter(file => OURS.test(file) && !NOT_OURS.test(file) && fs.existsSync(path.join(ROOT, file)));
}

if (require.main === module) {
  const named = process.argv.slice(2).map(file => path.relative(ROOT, path.resolve(file)).split(path.sep).join("/"));
  const files = named.length ? named : everyScript();
  check(files).then(broken => {
    if (broken.length) { console.error(broken.join("\n")); process.exitCode = 1; }
    else console.log(`${files.length} scripts can be read.`);
  }).catch(error => { console.error(error.message || error); process.exitCode = 1; });
}

module.exports = { check, everyScript };
