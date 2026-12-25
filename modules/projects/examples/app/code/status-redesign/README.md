# PulseBoard

Obsidian keyboard-first service uptime and incident triage console built on the **Precision SaaS · Obsidian Indigo** design system (with a **Chalk Violet** light mode toggle).

Open `index.html` in a browser — zero external requests or build tools required.

## Files

- `data.js` — four monitored services (`API Gateway`, `Auth & SSO`, `Billing Webhook`, `Search Index`), 24h uptime buckets, and incident timelines
- `metrics.js` — p95 latency and uptime helpers
- `dashboard.js` — filter pills (`All | Degraded | Operational`), 24h uptime strips, keyboard shortcuts (`1`–`3`, `Esc`), Light/Dark palette toggle, and live incident detail drawer
- `style.css` — Precision SaaS · Obsidian Indigo & Chalk Violet tokens and responsive desktop/phone layout
