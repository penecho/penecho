"use strict";
// Writes docs/architecture/moved-files.json: where each file of the last release before the move went. A file that was cut into parts
// points to the folder of its parts ("…/composer/"). --check only compares.
//   node tooling/architecture/moved-files.cjs [--check]
const fs = require("node:fs"), path = require("node:path"), { execFileSync } = require("node:child_process");
const { to } = require("./moved.cjs");

const ROOT = path.resolve(__dirname, "../.."), OUT = path.join(ROOT, "docs/architecture/moved-files.json"), BEFORE = "f811347a";
const old = execFileSync("git", ["ls-tree", "-r", "--name-only", "-z", BEFORE], { cwd:ROOT, encoding:"utf8", maxBuffer:64e6 }).split("\0").filter(Boolean);
const here = file => fs.existsSync(path.join(ROOT, file)), parts = file => `${file.replace(/\.[^./]+$/, "")}/`;
const place = file => { const now = to(file); return here(now) || !here(parts(now)) ? now : parts(now); };
const moved = Object.fromEntries(old.map(file => [file, place(file)]).filter(([from, now]) => now !== from));
const text = `${JSON.stringify(moved, null, 1)}\n`, gone = Object.entries(moved).filter(([, now]) => !here(now));
if (gone.length) { console.error(`These are named and not there:\n  ${gone.map(([from, now]) => `${from} → ${now}`).join("\n  ")}`); process.exitCode = 1; }
if (process.argv.includes("--check")) { if (fs.readFileSync(OUT, "utf8") !== text) { console.error("docs/architecture/moved-files.json is not up to date."); process.exitCode = 1; } }
else { fs.writeFileSync(OUT, text); console.log(`${Object.keys(moved).length} files moved.`); }
