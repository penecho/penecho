"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");

test("opening the Task service keeps diagram engines cold until a map is rendered", () => {
  const renderer = require.resolve("../../modules/code-map/render.js");
  require("../../modules/lines/http.js");
  require("../../modules/code-map/routes.js");
  require("../../modules/code-map/markup.js");
  const core = require("../../modules/code-map/core.js");
  assert.ok(core.store && core.rank);
  assert.equal(require.cache[renderer], undefined);
  assert.equal(typeof core.render.renderDiagram, "function");
  assert.equal(typeof core.render.inspectCodeMapLayout, "function");
  assert.equal(core.render, require(renderer));
});
