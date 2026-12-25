"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");
const styleFiles = [
  ...["public", "apps/web/canvas/styles", "apps/web/lines", "apps/web/access"].flatMap(folder => fs.readdirSync(path.join(root, folder))
    .filter(name => name.endsWith(".css"))
    .map(name => path.join(folder, name))),
  "apps/mobile/app/shell/app.css",
];

// The owner's rule: no underline styling anywhere in PenEcho's own interface.
// Active and hover states use colour, weight or a background instead. Generated
// bundles, design templates and example pages are output, not interface CSS.
test("PenEcho's interface styles never underline text", () => {
  const offenders = [];
  for (const relative of styleFiles) {
    const css = require("../helpers/source.js").source(relative);
    css.split(/\r?\n/).forEach((line, index) => {
      if (/text-decoration(?:-line)?\s*:\s*[^;{}]*\bunderline\b/.test(line)) {
        offenders.push(`${relative}:${index + 1}: ${line.trim().slice(0, 140)}`);
      }
    });
  }
  assert.deepEqual(offenders, [], `Remove underline styling from the product UI:\n${offenders.join("\n")}`);
});

test("Generated note cards keep links colour-only too", () => {
  const js = require("../helpers/source.js").source("packages/shared/note-card.js");
  assert.doesNotMatch(js, /text-decoration(?:-line)?\s*:\s*[^;{}]*\bunderline\b/);
  assert.doesNotMatch(js, /text-underline-offset|text-decoration-thickness/);
  assert.match(js, /\.nc a\{[^}]*text-decoration:none/);
});
