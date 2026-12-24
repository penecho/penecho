"use strict";
// Run with: node metrics.test.js
const assert = require("node:assert/strict");
const { computeP95 } = require("./metrics.js");

const tests = [
  ["returns 0 for empty or invalid sample buckets", () => {
    assert.equal(computeP95([]), 0);
    assert.equal(computeP95(null), 0);
    assert.equal(computeP95([NaN, undefined]), 0);
  }],
  ["preserves single-sample sparse buckets instead of dropping to 0", () => {
    assert.equal(computeP95([612]), 612);
    assert.equal(computeP95([284]), 284);
  }],
  ["sorts unsorted and multi-digit samples numerically rather than by arrival or string order", () => {
    assert.equal(computeP95([420, 88, 92, 95, 110]), 420);
    assert.equal(computeP95([1000, 9, 24, 120]), 1000);
    assert.equal(computeP95([{ ts: 200, ms: 90 }, { ts: 100, ms: 410 }]), 410);
  }],
  ["computes exact Math.ceil(0.95 * n) - 1 rank on a 20-sample window", () => {
    const shuffled = [17, 3, 19, 8, 12, 1, 20, 6, 14, 11, 2, 18, 9, 5, 15, 7, 13, 4, 16, 10];
    assert.equal(computeP95(shuffled), 19);
    const tens = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
    assert.equal(computeP95(tens), 190);
  }],
  ["does not mutate caller sample arrays", () => {
    const raw = [318, 92, 84, 112, 97];
    const snapshot = raw.slice();
    assert.equal(computeP95(raw), 318);
    assert.deepEqual(raw, snapshot);
  }],
];

let passed = 0;
for (const [index, [name, fn]] of tests.entries()) {
  try {
    fn();
    passed += 1;
    console.log(`ok ${index + 1} - ${name}`);
  } catch (error) {
    console.error(`not ok ${index + 1} - ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

console.log(`${passed}/${tests.length} tests passed`);
if (passed !== tests.length) process.exit(1);
