# PulseBoard

A lightweight service uptime and latency monitor tracking four core production services: **API Gateway**, **Auth & SSO**, **Billing Webhook**, and **Search Index**.

Open `index.html` in a browser — there are no external dependencies or build steps.

## Files

- `data.js` — service definitions, 5-minute latency sample windows, 24-hour uptime buckets, and incident logs
- `metrics.js` — p95 latency and uptime summary helpers (`computeP95`, `computeUptime`, `summarizeService`)
- `app.js` — renders the baseline service status table
- `style.css` — baseline layout and typography
