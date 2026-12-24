---
line: ../../lines/latency-p95-spike-bug.md
step: Work 2
who: "@codex"
started: {{when -5 10:22}}
took: 4 min
workflow id: small-bug-fix
workflow step: review
workflow step checking: yes
workflow run: 1
review: P0=0 P1=1 P2=0 P3=0
reviewed: {{when -5 10:30}}
---

# Work 2: Latency p95 spikes drop to 0 ms

[Back to latency-p95-spike-bug.md](../../lines/latency-p95-spike-bug.md)

## Asked

> Workflow "Small bug fix": Review.

## Result

<!-- result: the agent's last message -->
### Bug fix review

- [P1] `metrics.js`: `computeP95` fixes the 1-sample guard, but it still indexes `samples` in unsorted arrival order. When out-of-order telemetry arrives — such as Search Index's `[318, 92, 84, 112, 97, 88, 104, 95, 89, 101]` — it reports `101 ms` instead of the true `318 ms` tail spike. Sorting a fresh numeric copy with `(a, b) => a - b` before taking `Math.ceil(0.95 * sorted.length) - 1` also avoids mutating the caller's array and prevents JavaScript's default lexicographical sort bug on `[1000, 9, 24, 120]`.

Review: P0=0 P1=1 P2=0 P3=0
<!-- /result -->

## How it was done

- Ran `bug-fix-review` Challenger against the diff in `metrics.js` and `data.js`
- Verified `computeP95([612])` now returns `612`, then tested `Search Index`'s unsorted sample array `[318, 92, 84, 112, 97, 88, 104, 95, 89, 101]` and observed `101` instead of `318`
- Logged `[P1]` finding for unsorted arrival order and numeric-copy safety
