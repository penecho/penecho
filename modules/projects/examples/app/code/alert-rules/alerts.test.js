"use strict";
// Run with: node alerts.test.js
const assert = require("node:assert/strict");
const {
  DEFAULT_RULES,
  isMuted,
  evaluateRule,
  evaluateAll,
  buildWebhookPayload,
} = require("./alerts.js");

const NOW = Date.parse("2026-12-10T16:00:00.000Z");

const tests = [
  ["fires when p95 latency exceeds threshold and stays ok at or below threshold", () => {
    const rule = {
      id: "rule-billing-p95",
      name: "Billing Webhook high p95",
      serviceId: "billing-webhook",
      metric: "p95",
      operator: ">",
      threshold: 400,
      unit: "ms",
      severity: "critical",
      channel: "ops-webhook:payments-oncall",
      enabled: true,
      muteUntil: null,
    };
    const firing = evaluateRule(rule, { serviceId: "billing-webhook", p95Ms: 612, uptimePct: 98.74 }, NOW);
    assert.equal(firing.status, "firing");
    assert.equal(firing.triggered, true);
    assert.equal(firing.actual, 612);

    const healthy = evaluateRule(rule, { serviceId: "billing-webhook", p95Ms: 400, uptimePct: 99.98 }, NOW);
    assert.equal(healthy.status, "ok");
    assert.equal(healthy.triggered, false);
  }],
  ["fires when uptime drops below SLA threshold", () => {
    const rule = {
      id: "rule-gateway-uptime",
      name: "API Gateway SLA floor",
      serviceId: "api-gateway",
      metric: "uptime",
      operator: "<",
      threshold: 99.95,
      unit: "%",
      severity: "critical",
      enabled: true,
      muteUntil: null,
    };
    const breach = evaluateRule(rule, { serviceId: "api-gateway", p95Ms: 84, uptimePct: 99.82 }, NOW);
    assert.equal(breach.status, "firing");
    assert.equal(breach.triggered, true);

    const safe = evaluateRule(rule, { serviceId: "api-gateway", p95Ms: 84, uptimePct: 99.98 }, NOW);
    assert.equal(safe.status, "ok");
    assert.equal(safe.triggered, false);
  }],
  ["suppresses alerts inside an active mute window and resumes once expired", () => {
    const activeMute = {
      ...DEFAULT_RULES[0],
      muteUntil: "2026-12-10T17:00:00.000Z",
    };
    assert.equal(isMuted(activeMute, NOW), true);
    const mutedResult = evaluateRule(activeMute, { serviceId: "billing-webhook", p95Ms: 612, uptimePct: 98.74 }, NOW);
    assert.equal(mutedResult.status, "muted");
    assert.equal(mutedResult.breached, true);
    assert.equal(mutedResult.triggered, false);

    const expiredMute = {
      ...DEFAULT_RULES[0],
      muteUntil: "2026-12-10T15:30:00.000Z",
    };
    assert.equal(isMuted(expiredMute, NOW), false);
    const resumed = evaluateRule(expiredMute, { serviceId: "billing-webhook", p95Ms: 612, uptimePct: 98.74 }, NOW);
    assert.equal(resumed.status, "firing");
    assert.equal(resumed.triggered, true);
  }],
  ["evaluateAll aggregates fleet rule counts and builds deterministic dry-run webhook payloads", () => {
    const snapshots = [
      { serviceId: "api-gateway", p95Ms: 84, uptimePct: 99.98 },
      { serviceId: "auth-sso", p95Ms: 52, uptimePct: 99.99 },
      { serviceId: "billing-webhook", p95Ms: 612, uptimePct: 98.74 },
      { serviceId: "search-index", p95Ms: 318, uptimePct: 99.94 },
    ];
    const summary = evaluateAll(DEFAULT_RULES, snapshots, NOW);
    assert.equal(summary.firing.length, 1);
    assert.equal(summary.ok.length, 3);
    assert.equal(summary.muted.length, 0);

    const payload = buildWebhookPayload(DEFAULT_RULES[0], summary.firing[0], {
      dryRun: true,
      nowIso: "2026-12-10T16:00:00.000Z",
    });
    assert.equal(payload.event, "pulseboard.alert");
    assert.equal(payload.dryRun, true);
    assert.equal(payload.delivered, false);
    assert.equal(payload.serviceId, "billing-webhook");
    assert.equal(payload.actual, 612);
    assert.equal(payload.threshold, 400);
    assert.equal(payload.status, "firing");
  }],
];

let passed = 0;
for (const [index, [name, fn]] of tests.entries()) {
  try {
    fn();
    passed += 1;
    console.log(`ok ${index + 1} - ${name}`);
  } catch (error) {
    console.error(`not ok ${index + 1} - ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

console.log(`${passed}/${tests.length} tests passed`);
if (passed !== tests.length) process.exit(1);
