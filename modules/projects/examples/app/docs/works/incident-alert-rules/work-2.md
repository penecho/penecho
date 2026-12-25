---
line: ../../lines/incident-alert-rules.md
step: Work 2
who: "@codex"
started: {{when -1 15:55}}
took: 28 min
workflow id: large-feature
workflow step: build
workflow run: 1
from: {{commit status-redesign}}
to: {{commit alert-rules}}
---

# Work 2: Configurable incident alert rules

[Back to incident-alert-rules.md](../../lines/incident-alert-rules.md)

## Asked

> Workflow "Large feature": Build the parts.

## Result

<!-- result: the agent's last message -->
**Built all three parts from `alert-rules-plan.md` on branch `alert-rules` (branched from `status-redesign`).**

- `alerts.js`: Implemented `DEFAULT_RULES`, `isMuted`, `evaluateRule`, `evaluateAll`, and `buildWebhookPayload` supporting both Node CommonJS and browser globals.
- `alerts.test.js`: Added 4 deterministic Node `assert` tests; ran `node alerts.test.js` (`4/4 tests passed`).
- `alerts-ui.js`, `index.html`, `style.css`: Added the top-bar **Alert rules** button (`1 firing` badge, `A` shortcut), slide-over Alert Rules drawer with inline threshold controls, `Mute 1h` / `Unmute rule` toggles, and **Dry-run webhook** JSON payload preview (`Simulated · 0 network calls`).
<!-- /result -->

## How it was done

- Created branch `alert-rules` from `status-redesign`
- Implemented `alerts.js` and `alerts.test.js`, running `node alerts.test.js` (`4/4 tests passed`)
- Wired `alerts-ui.js` into `index.html` and `style.css` using `window.PulseDashboard` hooks and verified live firing, mute transitions, and dry-run payload previews
- Committed on `alert-rules`
