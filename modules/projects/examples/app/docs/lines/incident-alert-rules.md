---
id: {{id 3}}
status: ready
branch: {{branch alert-rules}}
base: {{branch status-redesign}}
area: Work
labels: Code
priority: 2
created: {{when -1 10:05}}
code: {{code}}
workflow: large-feature@1.0.0
workflow run: 1
workflow state: done
who: "@claude"
finished: {{when -1 16:35}}
---

# Configurable incident alert rules

<!-- status: PenEcho keeps this current -->
> [!status] Finished. The changes are on alert-rules, not merged
<!-- /status -->

## Ask · {{when -1 10:05}}

Add configurable p95 latency and SLA uptime alert rules on top of `status-redesign`, including per-rule mute windows and a dry-run webhook tester so on-call engineers can check payloads without sending live pages. Plan the parts first before building.

## [x] Work 1 · @antigravity · 9 min

**Saved the 3-part implementation plan in [alert-rules-plan.md](../files/incident-alert-rules/alert-rules-plan.md).** Splits the work into Part 1 (`alerts.js` pure evaluator & mute-window logic), Part 2 (`alerts.test.js` 4 unit tests), and Part 3 (`alerts-ui.js` drawer + dry-run webhook preview on top of `status-redesign`). Nothing built yet.

[Details](../works/incident-alert-rules/work-1.md)

## Ask · {{when -1 15:55}} · Workflow

Workflow "Large feature": Build the parts.

<!-- penecho-workflow: run="1" step="build" -->

## [x] Work 2 · @codex · 28 min

**Built configurable alert rules, mute windows, and the dry-run webhook tester on branch `alert-rules` (branched from `status-redesign`).** All `4/4` tests in `alerts.test.js` pass, and the Alert Rules drawer opens from the top bar (`A` shortcut) with live threshold editing and JSON payload previews.

![Alert rules drawer](../files/incident-alert-rules/alert-rules.png)

- Added `alerts.js`: `evaluateRule`, `evaluateAll`, `isMuted`, and `buildWebhookPayload`
- Added `alerts.test.js`: 4/4 passing Node `assert` tests (`node alerts.test.js`)
- Added `alerts-ui.js` and updated `index.html` + `style.css` for the Alert Rules drawer and dry-run tester

Built on `status-redesign`, so it merges after `status-redesign`. Nothing is merged into `main`.

[Details](../works/incident-alert-rules/work-2.md)

## Ask · {{when -1 16:25}} · Workflow

Workflow "Large feature": Review the parts.

<!-- penecho-workflow: run="1" step="review" -->

## [x] Work 3 · @claude · 7 min

**Challengers (`code-review` & `acceptance-review`) signed off (`P0=0 P1=0 P2=1 P3=0`).** Verified the diff on `alert-rules`, ran `node alerts.test.js` (`4/4` pass), exercised live threshold edits, 1-hour mute transitions, and dry-run payloads (`0` network calls), with one `[P2]` suggestion to persist mute timestamps in `localStorage` in a follow-up.

[Details](../works/incident-alert-rules/work-3.md)
