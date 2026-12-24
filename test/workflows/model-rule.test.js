"use strict";
require("../helpers/safety.js");
// One model rule for Auto, the Workflow Chooser, workflow steps and Subtasks (modules/ratings/model-rule.js):
// the person's pick → the models set for that kind in Settings → Models, in their order, passing busy ones →
// the Agent index for that kind (within 5 points of the best, fastest free) → any ready model.
const test = require("node:test");
const assert = require("node:assert/strict");
const ModelRule = require("../../modules/ratings/model-rule.js");

const busyFrom = counts => x => counts[typeof x === "string" ? x : x.id] || 0;

test("kind and role tables follow the Agent index order", () => {
  assert.deepEqual(ModelRule.KIND_TO_ROLE, { plan:"planning", research:"research", design:"design", build:"coding", check:"review", write:"writing" });
  assert.deepEqual(ModelRule.DEFAULT_ROLE_ORDER, ["planning", "research", "design", "coding", "review", "writing"]);
  assert.equal(ModelRule.ROLE_TO_KIND.coding, "build");
  assert.equal(ModelRule.ROLE_TO_KIND.review, "check");
  assert.equal(ModelRule.ROLE_TO_KIND.data, "research");
  assert.equal(ModelRule.ROLE_TO_KIND["second-opinion"], "check");
  assert.deepEqual(ModelRule.ROLE_FALLBACK, { data:"research", "second-opinion":"review" });
});

test("pickInOrder passes a busy model for the next free one", () => {
  assert.equal(ModelRule.pickInOrder(["A", "B", "C"], busyFrom({ A:1 })), "B");
});

test("pickInOrder goes back to the first when all are busy, then rotates down the list", () => {
  assert.equal(ModelRule.pickInOrder(["A", "B", "C"], busyFrom({ A:1, B:1, C:1 })), "A");
  assert.equal(ModelRule.pickInOrder(["A", "B", "C"], busyFrom({ A:2, B:1, C:1 })), "B");
  assert.equal(ModelRule.pickInOrder(["A", "B", "C"], busyFrom({ A:2, B:2, C:1 })), "C");
});

test("pickInOrder with nothing set gives null", () => {
  assert.equal(ModelRule.pickInOrder([], () => 0), null);
  assert.equal(ModelRule.pickInOrder(null, () => 0), null);
});

test("roleListFor uses the role's own list, then its fallback role, else nothing", () => {
  const roles = { research:["R1"], review:["C1", "C2"], data:[], coding:["B1"], "my-role":[] };
  assert.deepEqual(ModelRule.roleListFor(roles, "coding"), ["B1"]);
  assert.deepEqual(ModelRule.roleListFor(roles, "data"), ["R1"]);
  assert.deepEqual(ModelRule.roleListFor(roles, "second-opinion"), ["C1", "C2"]);
  assert.deepEqual(ModelRule.roleListFor({ ...roles, data:["D1"] }, "data"), ["D1"]);
  assert.deepEqual(ModelRule.roleListFor(roles, "my-role"), []);
  assert.deepEqual(ModelRule.roleListFor(roles, "planning"), []);
  assert.deepEqual(ModelRule.roleListFor(null, "coding"), []);
});

test("pickFromIndex keeps only models within 5 points of the best and takes the fastest", () => {
  const rows = [
    { id:"best", points:90, minutes:20 },
    { id:"near", points:85, minutes:10 },
    { id:"far-fast", points:84, minutes:1 },
  ];
  const got = ModelRule.pickFromIndex(rows, { busyOf:() => 0 });
  assert.equal(got.row.id, "near");
  assert.deepEqual(got.band.map(r => r.id), ["best", "near"]);
  assert.ok(got.why);
});

test("pickFromIndex skips busy models in the band", () => {
  const rows = [
    { id:"best", points:90, minutes:20 },
    { id:"near", points:88, minutes:10 },
  ];
  assert.equal(ModelRule.pickFromIndex(rows, { busyOf:busyFrom({ near:1 }) }).row.id, "best");
});

test("pickFromIndex takes the least busy when the whole band is busy, then the fastest", () => {
  const rows = [
    { id:"best", points:90, minutes:20 },
    { id:"near", points:88, minutes:10 },
    { id:"also", points:87, minutes:5 },
  ];
  assert.equal(ModelRule.pickFromIndex(rows, { busyOf:busyFrom({ best:1, near:1, also:2 }) }).row.id, "near");
  assert.equal(ModelRule.pickFromIndex(rows, { busyOf:busyFrom({ best:1, near:1, also:1 }) }).row.id, "also");
});

test("pickFromIndex: the whole top band busy → the next free tier (within 5 points of the best free one), fastest", () => {
  const rows = [
    { id:"A", points:93, minutes:9 },
    { id:"B", points:93, minutes:6 },
    { id:"C", points:87.3, minutes:2 },
  ];
  const got = ModelRule.pickFromIndex(rows, { busyOf:busyFrom({ A:1, B:1 }) });
  assert.equal(got.row.id, "C", "C is free 5.7 points below: a free model beats a second job on a busy one");
  assert.match(got.why, /top band.*running a job.*next free/i);
  // The free tier is near the best free one: D is 6 points under C, E is inside; the fastest of the tier wins, then points, then order.
  const tier = [
    { id:"A", points:93, minutes:9 },
    { id:"C", points:87, minutes:4 },
    { id:"D", points:81, minutes:1 },
    { id:"E", points:84, minutes:3 },
    { id:"F", points:84, minutes:3 },
  ];
  assert.equal(ModelRule.pickFromIndex(tier, { busyOf:busyFrom({ A:1 }) }).row.id, "E");
  assert.equal(ModelRule.pickFromIndex(tier, { busyOf:busyFrom({ A:1, E:1 }) }).row.id, "F");
  assert.equal(ModelRule.pickFromIndex(tier, { busyOf:busyFrom({ A:1, C:1, E:1, F:1 }) }).row.id, "D", "only D free: D");
});

test("pickFromIndex: every model busy → the least busy in the top band, then the fastest", () => {
  const rows = [
    { id:"A", points:93, minutes:9 },
    { id:"B", points:93, minutes:6 },
    { id:"C", points:87.3, minutes:2 },
  ];
  assert.equal(ModelRule.pickFromIndex(rows, { busyOf:busyFrom({ A:1, B:1, C:1 }) }).row.id, "B");
  assert.equal(ModelRule.pickFromIndex(rows, { busyOf:busyFrom({ A:1, B:2, C:1 }) }).row.id, "A", "C is never picked over the band while it is busy too");
  assert.match(ModelRule.pickFromIndex(rows, { busyOf:busyFrom({ A:1, B:1, C:1 }) }).why, /all were running a job, so the least busy/);
});

test("pickFromIndex puts unknown times last, then higher points, then the given order", () => {
  const rows = [
    { id:"unknown", points:90 },
    { id:"timed", points:86, minutes:30 },
  ];
  assert.equal(ModelRule.pickFromIndex(rows, { busyOf:() => 0 }).row.id, "timed");
  const ties = [
    { id:"lower", points:86 },
    { id:"higher", points:89 },
    { id:"higher-2", points:89 },
  ];
  assert.equal(ModelRule.pickFromIndex(ties, { busyOf:() => 0 }).row.id, "higher");
});

test("pickFromIndex honours a different near and empty input", () => {
  const rows = [{ id:"a", points:90, minutes:20 }, { id:"b", points:80, minutes:1 }];
  assert.equal(ModelRule.pickFromIndex(rows, { busyOf:() => 0, near:10 }).row.id, "b");
  assert.equal(ModelRule.pickFromIndex([], { busyOf:() => 0 }), null);
  assert.equal(ModelRule.pickFromIndex(null), null);
});
