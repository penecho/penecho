"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../../modules/projects/format.js");
const Workflows = require("../../modules/workflows/workflows.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");

// A Task whose run died (crash, restart, full disk) goes back to Not started, but its workflow header still says running and
// its step Work was never closed. Steps must then say Not started, not "Step 1 of 2 · Working" with a timer.

const WF = {
  id:"large-feature", name:"Large feature", format:2,
  steps:[
    { id:"plan", name:"Plan", type:"normal", when:{ kind:"always" } },
    { id:"build", name:"Build", type:"normal", when:{ kind:"always" } },
  ],
};
const workflows = { get:id => (id === WF.id ? { workflow:WF } : null), getRules:() => Workflows.DEFAULT_RULES };
const readDetail = w => (w.id === "work-1" ? { front:{ "workflow run":"1", "workflow step":"plan", "workflow step started at":"2026-12-13T09:48:00Z" } } : null);

function lineDoc(status) {
  return F.parseLine([
    "---",
    `status: ${status}`,
    "who: @antigravity",
    "created: 2026-12-13 09:48",
    "workflow: large-feature@1.0.0",
    "workflow run: 1",
    "workflow state: running",
    "---",
    "",
    "# Sticky header",
    "",
    "## Ask · 2026-12-13 09:48",
    "Very good, pls implement codes",
    "",
    "## [ ] Work 1 · @antigravity",
    "[Details](../works/sticky/work-1.md)",
    "",
  ].join("\n"));
}

test("a Not started Task with no live run shows its open step as not started, with no timer", () => {
  const state = WorkflowRun.stateOf(lineDoc("not-started"), { workflows, readDetail });
  const plan = state.steps[0];
  assert.equal(plan.state, "stopped");
  assert.equal(plan.why, "Not started");
  assert.equal(plan.idle, true);
  assert.equal(plan.endedAt, null);
  assert.equal(plan.durationMs, null);
  assert.equal(state.steps[1].state, "next");
  assert.equal(state.canChange, true, "the workflow can still be changed before Step 1 finishes");
});

test("a Stopped Task with no live run says its step did not finish", () => {
  const plan = WorkflowRun.stateOf(lineDoc("stopped"), { workflows, readDetail }).steps[0];
  assert.equal(plan.state, "stopped");
  assert.equal(plan.why, "Did not finish");
});

test("a working Task keeps its open step running", () => {
  const plan = WorkflowRun.stateOf(lineDoc("working"), { workflows, readDetail }).steps[0];
  assert.equal(plan.state, "running");
  assert.equal(plan.idle, undefined);
});

test("a Not started Task whose run is still live keeps its step running", () => {
  const service = { key:(p, s) => `${p.id}:${s}`, runs:new Set(["p1:sticky"]), live:new Map(), heldWorks:() => [], presets:{ list:() => ({ presets:[] }) } };
  const plan = WorkflowRun.stateOf(lineDoc("not-started"), { service, project:{ id:"p1" }, slug:"sticky", workflows, readDetail }).steps[0];
  assert.equal(plan.state, "running");
});
