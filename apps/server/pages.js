"use strict";
// In a checkout the page files are built from apps/web before the server answers, whenever a source changed (tooling/build/web.cjs).
// An installed copy carries them built and never comes past the first line.
const fs = require("node:fs"), path = require("node:path"), { spawnSync } = require("node:child_process");

function buildPagesIfNeeded(root) {
  const builder = path.join(root, "tooling", "build", "web.cjs");
  if (!fs.existsSync(path.join(root, ".git")) || !fs.existsSync(builder) || require(builder).isBuilt()) return false;
  const made = spawnSync(process.execPath, [builder], { cwd:root, encoding:"utf8", windowsHide:true, env:{ ...process.env, ELECTRON_RUN_AS_NODE:"1" } });
  if (made.status === 0) return true;
  console.error(`The pages could not be built, so they may be old or missing. Run npm install, then npm run build.\n${String(made.stderr || made.error?.message || "").trim()}`);
  return false;
}

module.exports = { buildPagesIfNeeded };
