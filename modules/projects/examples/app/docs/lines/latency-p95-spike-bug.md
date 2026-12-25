---
id: {{id 1}}
status: ready
branch: {{branch fix-p95-window}}
base: {{branch main}}
area: Work
labels: Code
priority: 1
created: {{when -5 10:15}}
code: {{code}}
workflow: small-bug-fix@1.0.0
workflow run: 1
workflow state: done
who: "@claude"
finished: {{when -5 11:14}}
---

# Latency p95 spikes drop to 0 ms

<!-- status: PenEcho keeps this current -->
> [!status] Finished. The changes are on fix-p95-window, not merged
<!-- /status -->

## Ask · {{when -5 10:15}}

During quiet-hour traffic, Billing Webhook's 5-minute p95 suddenly drops to `0 ms` even though it is degraded (see the red circle). Find the root cause in `metrics.js` and add unit tests so sparse windows stay accurate.

![p95-bug.png](../files/latency-p95-spike-bug/p95-bug.png)

## [x] Work 1 · @claude · 6 min

**Removed the `< 2` sample early return in `computeP95`.** Single-sample sparse buckets like Billing Webhook's `[612]` now return `612 ms` instead of dropping to `0 ms`, with initial unit tests in `metrics.test.js`.

[Details](../works/latency-p95-spike-bug/work-1.md)

## Ask · {{when -5 10:22}} · Workflow

Workflow "Small bug fix": Review.

<!-- penecho-workflow: run="1" step="review" -->

## [x] Work 2 · @codex · 4 min

**Challenger (`bug-fix-review`) found 1 blocking issue (`P1`).** `[P1]` `computeP95` in `metrics.js` still indexes arrival order without sorting a numeric copy — out-of-order telemetry like Search Index's `[318, 92, 84, …, 101]` returns `101 ms` instead of `318 ms`, and sorting in place would mutate the caller's array.

[Details](../works/latency-p95-spike-bug/work-2.md)

## Ask · {{when -5 10:26}} · Workflow

Workflow "Small bug fix": Fix what the review found.

<!-- penecho-workflow: run="1" step="fix-findings" -->

## [x] Work 3 · @claude · 5 min

**Fixed both sparse and unsorted latency windows on `fix-p95-window`.** `computeP95` now extracts finite latencies into a fresh array, sorts numerically `(a, b) => a - b`, and indexes `Math.ceil(0.95 * sorted.length) - 1` without mutating caller data.

![After the fix](../files/latency-p95-spike-bug/p95-fixed.png)

- `metrics.js`: preserves 1-sample buckets (`612 ms`) and sorts out-of-order telemetry (`Search Index` now shows `318 ms` instead of `101 ms`)
- `metrics.test.js`: 5/5 Node `assert` tests pass (`node metrics.test.js`)

Nothing is merged into `main`.

[Details](../works/latency-p95-spike-bug/work-3.md)
