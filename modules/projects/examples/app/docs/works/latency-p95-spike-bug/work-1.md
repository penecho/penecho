---
line: ../../lines/latency-p95-spike-bug.md
step: Work 1
who: "@claude"
started: {{when -5 10:15}}
took: 6 min
workflow id: small-bug-fix
workflow step: fix
workflow run: 1
reviewed: {{when -5 10:30}}
---

# Work 1: Latency p95 spikes drop to 0 ms

[Back to latency-p95-spike-bug.md](../../lines/latency-p95-spike-bug.md)

## Asked

> During quiet-hour traffic, Billing Webhook's 5-minute p95 suddenly drops to `0 ms` even though it is degraded (see the red circle). Find the root cause in `metrics.js` and add unit tests so sparse windows stay accurate.

## Result

<!-- result: the agent's last message -->
**Removed the `< 2` sample early return in `computeP95`.**

- Root cause: `metrics.js` returned `0` whenever `samples.length < 2`, causing Billing Webhook's quiet-hour 1-sample bucket (`[612]`) to display `0 ms`.
- Changed `computeP95` to allow `samples.length === 1` and return `samples[0]`.
- Added initial `metrics.test.js` covering empty and single-sample windows.
<!-- /result -->

## How it was done

- Inspected `p95-bug.png` showing `Billing Webhook` at `0 ms` for a `1 sample (sparse)` window
- Read `metrics.js` and `data.js` on `main`
- Updated `computeP95` to drop the `samples.length < 2` guard and added initial tests
