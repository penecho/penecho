"use strict";

require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const css = require("../helpers/source.js").source("apps/web/lines/line.css");
const rulesFor = selector => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .filter(([, sel]) => sel.split(",").some(s => s.trim() === selector))
  .map(([, , body]) => body);

test("an Ask's quote keeps its Work label on one line beside long words", () => {
  // The label must not shrink to nothing and break inside a word ("Wo / rk / 1") when the quoted words are long.
  const label = rulesFor(".ln-ask-quotes .lp-quote:not(.lp-sch-quote) strong").join(";");
  assert.match(label, /max-width:\s*\d+%/, "a very long label is capped instead of crowding out the words");
  assert.doesNotMatch(label, /min-width:\s*0/);
  assert.doesNotMatch(label, /flex:\s*0 1/);
  assert.deepEqual(rulesFor(".ln-ask-quotes .lp-quote strong"), [], "no rule lets every quote label shrink");
  assert.match(rulesFor(".lp-quote strong").join(";"), /flex:\s*none/, "labels keep their own width by default");
});
