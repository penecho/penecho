"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const railCss = require("../helpers/source.js").source("apps/web/lines/rail.css");

test("rail sidebar reserves right padding on hover/focus-within instead of using a translucent ::after overlay", () => {
  assert.doesNotMatch(
    railCss,
    /\.rail-line(?:\.on)?::after\b/,
    "rail.css must not paint a ::after gradient with translucent --hover/--line-active tokens over .rail-title",
  );
  assert.match(
    railCss,
    /#rail\s+\.rail-line-item:is\(:hover,\s*:focus-within\)\s*>\s*\.rail-line\s*\{[^}]*padding-right:\s*var\(--rail-menu-space,\s*76px\)\s*!important;/,
    "hovered/focused rail rows must reserve --rail-menu-space padding-right so .rail-title cannot overlap pin/archive/more buttons",
  );
  assert.match(
    railCss,
    /#rail\s+\.rail-line-item\.has-sch-count:is\(:hover,\s*:focus-within\)\s*>\s*\.rail-line\s*\{[^}]*padding-right:\s*calc\(var\(--rail-menu-space,\s*76px\)\s*\+\s*26px\)\s*!important;/,
    "scheduled rail rows with a run-count badge must reserve extra right padding on hover/focus-within",
  );
  assert.match(
    railCss,
    /#rail\s+\.rail-line\s+\.rail-title\s*\{[^}]*mask-image:\s*linear-gradient\(to right,\s*#000 calc\(100% - 26px\),\s*transparent\)/,
    ".rail-title must keep its mask-image fade so long titles fade cleanly before the hover buttons in both light and dark modes",
  );
});
