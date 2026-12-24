# Configurable Incident Alert Rules — Implementation Plan

- **Base branch:** `status-redesign`
- **Target branch:** `alert-rules`
- **Workflow:** `large-feature@1.0.0` (Step 1 · Plan)

## 1. Goal

Add configurable p95 latency and SLA uptime alert rules on top of the redesigned PulseBoard status dashboard (`status-redesign`), with per-rule mute windows and an offline dry-run webhook tester so on-call engineers can verify alert thresholds and payloads without sending live pages.

## 2. Independent Parts & Interfaces

### Part 1 — Pure Rule & Mute-Window Evaluator (`alerts.js`)

- **Owns:** `alerts.js`
- **Exports (`globalThis.PulseAlerts` & CommonJS `module.exports`):**
  - `DEFAULT_RULES`: 4 baseline rules covering `Billing Webhook` (`p95 > 400 ms`), `Search Index` (`p95 > 350 ms`), `API Gateway` (`uptime < 99.95%`), and `Auth & SSO` (`uptime < 99.95%`).
  - `isMuted(rule, nowMs)`: returns `true` only when `rule.muteUntil` parses to a valid timestamp strictly after `nowMs`.
  - `evaluateRule(rule, snapshot, nowMs)`: evaluates `p95` (`>`) and `uptime` (`<`), returning `{ ruleId, serviceId, status: "firing" | "muted" | "ok" | "disabled" | "unknown", triggered, breached, muted, actual, threshold, reason }`.
  - `evaluateAll(rules, snapshots, nowMs)`: aggregates `{ results, firing, muted, ok }` across the fleet.
  - `buildWebhookPayload(rule, evaluation, { dryRun, nowIso })`: returns a deterministic offline JSON payload (`dryRun: true`, `delivered: false`) with zero network calls.

### Part 2 — Unit Test Suite (`alerts.test.js`)

- **Owns:** `alerts.test.js`
- **Coverage:** 4 standalone Node `assert` tests executable via `node alerts.test.js`:
  1. p95 breach vs. at-or-below threshold boundary
  2. SLA uptime drop below floor vs. healthy uptime
  3. Active mute-window suppression vs. automatic resumption after expiry
  4. Fleet summary via `evaluateAll` + deterministic dry-run webhook payload contract

### Part 3 — Alert Rules Drawer & Dry-Run Tester (`alerts-ui.js`, `index.html`, `style.css`)

- **Owns:** `alerts-ui.js`, updated `index.html`, updated `style.css`
- **Consumes:** `window.PulseDashboard` (`getServices`, `getServiceP95`, `closeDrawer`) and `window.PulseAlerts`
- **UI behaviors:**
  - Top-bar **Alert rules** button showing live firing/muted count (`A` keyboard shortcut).
  - Slide-over Alert Rules drawer styled with Precision SaaS · Obsidian Indigo & Chalk Violet tokens.
  - Inline numeric threshold editing, one-click `Mute 1h` / `Unmute rule` toggle, and **Dry-run webhook** JSON preview panel (`Simulated · 0 network calls`).

## 3. Done When

1. `node alerts.test.js` exits `0` with `4/4 tests passed`.
2. Opening `index.html` shows `Alert rules · 1 firing` for `Billing Webhook` (`612 ms > 400 ms`).
3. Clicking `Mute 1h` transitions `Billing Webhook` from `FIRING` to `MUTED` and clears the active firing badge.
4. Clicking `Dry-run webhook` displays a structured JSON payload (`"dryRun": true, "delivered": false`) with zero network requests.
5. `status-redesign` behavior (filter pills, 24h uptime strips, incident drawer, Obsidian/Light toggle) continues working unchanged.
