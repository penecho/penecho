"use strict";

(function initPulseData(root) {
  function buildUptimeHours(baseMs, degradedHours = {}) {
    const hours = [];
    for (let h = 0; h < 24; h++) {
      const label = `${String(h).padStart(2, "0")}:00 UTC`;
      const override = degradedHours[h];
      hours.push({
        hour: label,
        state: override ? override.state : "operational",
        p95Ms: override ? override.p95Ms : baseMs + ((h * 7) % 15),
        note: override ? override.note : "All probes healthy",
      });
    }
    return hours;
  }

  const SERVICES = [
    {
      id: "api-gateway",
      name: "API Gateway",
      region: "us-east-1",
      owner: "Edge Platform",
      status: "operational",
      slaPct: 99.95,
      uptimePct: 99.98,
      windowLabel: "5m · 12 samples",
      latestWindowSamples: [42, 38, 51, 47, 44, 63, 39, 49, 58, 41, 46, 84],
      rolling24hSamples: [36, 39, 41, 44, 46, 48, 51, 55, 61, 68, 74, 84],
      uptime24h: buildUptimeHours(54),
      incidents: [
        {
          id: "INC-412",
          title: "Brief TLS handshake latency bump in us-east-1b",
          severity: "minor",
          state: "resolved",
          startedAt: "Yesterday · 19:14 UTC",
          duration: "11 min",
          summary: "Edge TLS session cache flushed during certificate rotation; latency returned to baseline within 11 minutes.",
          updates: [
            { at: "19:25 UTC", author: "Edge Platform", text: "Session ticket ring synced across all 12 edge nodes. Resolved." },
            { at: "19:14 UTC", author: "Automated probe", text: "p95 briefly reached 142 ms in us-east-1b during cert rollover." },
          ],
        },
      ],
    },
    {
      id: "auth-sso",
      name: "Auth & SSO",
      region: "global-edge",
      owner: "Identity",
      status: "operational",
      slaPct: 99.95,
      uptimePct: 99.99,
      windowLabel: "5m · 10 samples",
      latestWindowSamples: [28, 31, 25, 34, 29, 36, 27, 32, 30, 52],
      rolling24hSamples: [24, 26, 28, 29, 31, 33, 35, 38, 42, 46, 49, 52],
      uptime24h: buildUptimeHours(34),
      incidents: [],
    },
    {
      id: "billing-webhook",
      name: "Billing Webhook",
      region: "us-east-1",
      owner: "Payments",
      status: "degraded",
      slaPct: 99.90,
      uptimePct: 98.74,
      windowLabel: "5m · 1 sample (sparse)",
      latestWindowSamples: [612],
      rolling24hSamples: [118, 126, 134, 148, 165, 192, 240, 310, 415, 498, 560, 612],
      uptime24h: buildUptimeHours(135, {
        21: { state: "degraded", p95Ms: 498, note: "Retry queue depth crossed 400 jobs" },
        22: { state: "degraded", p95Ms: 560, note: "Worker autoscaler adding 4 pods" },
        23: { state: "degraded", p95Ms: 612, note: "INC-418 active — webhook delivery elevated" },
      }),
      incidents: [
        {
          id: "INC-418",
          title: "Webhook retry backlog elevating p95 latency past 600 ms",
          severity: "high",
          state: "investigating",
          startedAt: "Today · 09:42 UTC",
          duration: "46 min",
          summary: "Invoice-finalized burst saturated the default 8-worker queue in us-east-1. Sparse quiet-hour traffic masked the early spike when 1-sample windows rounded to 0 ms.",
          updates: [
            { at: "10:18 UTC", author: "Payments On-Call", text: "Scaled webhook consumers from 8 to 16 pods; queue depth falling from 640 to 190." },
            { at: "10:02 UTC", author: "Payments On-Call", text: "Confirmed downstream partner endpoint returning 429; exponential backoff jitter enabled." },
            { at: "09:42 UTC", author: "Automated probe", text: "Delivery p95 climbed to 612 ms on Billing Webhook (us-east-1)." },
          ],
        },
      ],
    },
    {
      id: "search-index",
      name: "Search Index",
      region: "eu-west-1",
      owner: "Discovery",
      status: "operational",
      slaPct: 99.90,
      uptimePct: 99.94,
      windowLabel: "5m · 10 samples (out-of-order)",
      latestWindowSamples: [318, 92, 84, 112, 97, 88, 104, 95, 89, 101],
      rolling24hSamples: [78, 84, 89, 92, 96, 101, 108, 118, 134, 162, 194, 318],
      uptime24h: buildUptimeHours(96, {
        16: { state: "degraded", p95Ms: 286, note: "Shard rebalance in eu-west-1a" },
      }),
      incidents: [
        {
          id: "INC-415",
          title: "Shard merge caused 4-minute query tail spike",
          severity: "minor",
          state: "resolved",
          startedAt: "Today · 02:15 UTC",
          duration: "4 min",
          summary: "Scheduled segment merge briefly increased cold-cache query latency to 286 ms.",
          updates: [
            { at: "02:19 UTC", author: "Discovery", text: "Merge completed and query latency normalized to 96 ms." },
          ],
        },
      ],
    },
  ];

  const PULSE_DATA = {
    environment: "Production",
    updatedLabel: "Updated 14s ago · UTC",
    services: SERVICES,
    SERVICES,
  };

  root.PULSE_DATA = PULSE_DATA;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = PULSE_DATA;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
