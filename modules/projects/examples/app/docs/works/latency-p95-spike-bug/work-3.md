---
line: ../../lines/latency-p95-spike-bug.md
step: Work 3
who: "@claude"
started: {{when -5 10:26}}
took: 5 min
workflow id: small-bug-fix
workflow step: fix-findings
workflow run: 1
from: {{commit main}}
to: {{commit fix-p95-window}}
---

# Work 3: Latency p95 spikes drop to 0 ms

[Back to latency-p95-spike-bug.md](../../lines/latency-p95-spike-bug.md)

## Asked

> Workflow "Small bug fix": Fix what the review found.

## Result

<!-- result: the agent's last message -->
**Fixed the `[P1]` Challenger finding on `fix-p95-window`.**

- `metrics.js`: `computeP95(samples)` extracts valid non-negative numbers (supporting both numeric samples and `{ ts, ms }` telemetry objects) into a fresh copy, sorts numerically with `(a, b) => a - b`, and selects `sorted[Math.ceil(0.95 * sorted.length) - 1]`.
- `Billing Webhook` sparse 1-sample window `[612]` now reports `612 ms`, and `Search Index` out-of-order telemetry `[318, 92, 84, 112, 97, 88, 104, 95, 89, 101]` reports `318 ms`.
- `metrics.test.js`: expanded to 5 Node `assert` tests (empty buckets, 1-sample buckets, unsorted & multi-digit numeric sort, 20-sample rank formula, and input non-mutation). Ran `node metrics.test.js` — `5/5 tests passed`.
<!-- /result -->

## How it was done

- Updated `computeP95` in `metrics.js` to build a non-mutating numeric copy before indexing `Math.ceil(0.95 * sorted.length) - 1`
- Expanded `metrics.test.js` to 5 tests and ran `node metrics.test.js` (`5/5 tests passed`)
- Verified rendered output for all four PulseBoard services and committed on `fix-p95-window`
