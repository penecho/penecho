"use strict";
// Reads this project's own source for a test: a file by its path, or a page file by its name wherever it lives.
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, "../..");
const { LARGE, partsOf } = require("../../apps/web/outputs.cjs");
const PAGE_FOLDERS = ["apps/web/lines", "packages/shared", "packages/diagrams/meeting-map", "apps/web/canvas/app", "apps/web/canvas/kit", "apps/web/canvas/styles", "apps/web/canvas/locales"];

// "line", "line.js" or "stats.css" → its place in the project.
function pageFile(name) {
  const file = /\.\w+$/.test(name) ? name : `${name}.js`, folder = PAGE_FOLDERS.find(place => LARGE[`${place}/${file}`] || fs.existsSync(path.join(ROOT, place, file)));
  if (!folder) throw new Error(`No page file is named ${file}.`);
  return `${folder}/${file}`;
}
// A large file is written in parts: a page file in the order apps/web/outputs.cjs gives, service.js and service/*.js, and what the server's
// main file is made of. A test reads them as one text.
const MADE_OF = { "apps/server/main.js":["packages/platform/places.js", "modules/canvas/library.js", "modules/canvas/bundle.js", "modules/canvas/command", "apps/server", "apps/server/routes"],
  "modules/canvas-agent/codex-native-host.mjs":["modules/canvas-agent/codex-native"] };
function parts(file) {
  const own = path.resolve(ROOT, file), places = MADE_OF[path.relative(ROOT, own).split(path.sep).join("/")] || [own.replace(/\.\w+$/, "")];
  return places.map(place => path.resolve(ROOT, place)).flatMap(place => !fs.existsSync(place) ? [] : !fs.statSync(place).isDirectory() ? place === own ? [] : [place]
    : fs.readdirSync(place, { recursive:place !== path.join(ROOT, "apps/server") }).filter(name => path.extname(name) === path.extname(own)).sort().map(name => path.join(place, name))).filter(one => one !== own);
}
const inProject = file => path.relative(ROOT, path.resolve(ROOT, file)).split(path.sep).join("/");
const files = file => LARGE[inProject(file)] ? partsOf(inProject(file)).map(one => path.join(ROOT, one)) : [path.resolve(ROOT, file), ...(/\.\w+$/.test(file) ? parts(file) : [])];
const source = file => files(file).map(one => fs.readFileSync(one, "utf8")).join("\n");
const page = name => source(pageFile(name));

module.exports = { ROOT, files, page, pageFile, parts, source };
