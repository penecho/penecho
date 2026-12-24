---
line: ../../lines/incident-alert-rules.md
step: Work 1
who: "@antigravity"
started: {{when -1 10:05}}
took: 9 min
workflow id: large-feature
workflow step: plan
workflow run: 1
reviewed: {{when -1 16:00}}
---

# Work 1: Configurable incident alert rules

[Back to incident-alert-rules.md](../../lines/incident-alert-rules.md)

## Asked

> Add configurable p95 latency and SLA uptime alert rules on top of `status-redesign`, including per-rule mute windows and a dry-run webhook tester so on-call engineers can check payloads without sending live pages. Plan the parts first before building.

## Result

<!-- result: the agent's last message -->
**Saved the 3-part implementation plan to [alert-rules-plan.md](../../files/incident-alert-rules/alert-rules-plan.md).**

1. **Part 1 — Pure rule evaluator (`alerts.js`):** Threshold evaluation (`p95 > ms` and `uptime < %`), timestamp-based mute windows (`isMuted`), fleet aggregation (`evaluateAll`), and offline dry-run webhook payload builder (`buildWebhookPayload`).
2. **Part 2 — Unit tests (`alerts.test.js`):** 4 deterministic Node `assert` tests covering p95 thresholds, SLA uptime floors, active/expired mute windows, and dry-run payload structure.
3. **Part 3 — Drawer UI & dry-run tester (`alerts-ui.js`, `index.html`, `style.css`):** Extends `status-redesign` via `window.PulseDashboard` with a top-bar firing badge (`A` shortcut), inline threshold inputs, 1-hour mute toggles, and live JSON payload preview with zero network requests.

No application code was changed during Step 1.
<!-- /result -->

## How it was done

- Inspected `status-redesign` branch (`dashboard.js`, `data.js`, `index.html`, `style.css`)
- Defined zero-overlap module interfaces and `Done when:` verification checks in `files/incident-alert-rules/alert-rules-plan.md`
