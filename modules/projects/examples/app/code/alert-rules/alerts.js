"use strict";

(function initPulseAlerts(root) {
  const DEFAULT_RULES = [
    {
      id: "rule-billing-p95",
      name: "Billing Webhook high p95",
      serviceId: "billing-webhook",
      serviceName: "Billing Webhook",
      metric: "p95",
      operator: ">",
      threshold: 400,
      unit: "ms",
      severity: "critical",
      channel: "ops-webhook:payments-oncall",
      enabled: true,
      muteUntil: null,
    },
    {
      id: "rule-search-p95",
      name: "Search Index tail latency",
      serviceId: "search-index",
      serviceName: "Search Index",
      metric: "p95",
      operator: ">",
      threshold: 350,
      unit: "ms",
      severity: "warning",
      channel: "slack:#discovery-ops",
      enabled: true,
      muteUntil: null,
    },
    {
      id: "rule-gateway-uptime",
      name: "API Gateway SLA floor",
      serviceId: "api-gateway",
      serviceName: "API Gateway",
      metric: "uptime",
      operator: "<",
      threshold: 99.95,
      unit: "%",
      severity: "critical",
      channel: "pager:edge-primary",
      enabled: true,
      muteUntil: null,
    },
    {
      id: "rule-auth-uptime",
      name: "Auth & SSO SLA floor",
      serviceId: "auth-sso",
      serviceName: "Auth & SSO",
      metric: "uptime",
      operator: "<",
      threshold: 99.95,
      unit: "%",
      severity: "critical",
      channel: "pager:identity-oncall",
      enabled: true,
      muteUntil: null,
    },
  ];

  function toMillis(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    return NaN;
  }

  function isMuted(rule, nowMs = Date.now()) {
    if (!rule || rule.muteUntil == null) return false;
    const until = toMillis(rule.muteUntil);
    return Number.isFinite(until) && until > nowMs;
  }

  function evaluateRule(rule, snapshot, nowMs = Date.now()) {
    if (!rule || !snapshot) {
      return {
        ruleId: rule?.id || "unknown",
        serviceId: rule?.serviceId || "",
        status: "unknown",
        triggered: false,
        breached: false,
        muted: false,
        reason: "Missing rule or metric snapshot",
      };
    }

    if (rule.enabled === false) {
      return {
        ruleId: rule.id,
        serviceId: rule.serviceId,
        status: "disabled",
        triggered: false,
        breached: false,
        muted: false,
        actual: null,
        threshold: rule.threshold,
        reason: "Rule disabled",
      };
    }

    const actual = rule.metric === "uptime" ? Number(snapshot.uptimePct) : Number(snapshot.p95Ms);
    const threshold = Number(rule.threshold);
    if (!Number.isFinite(actual) || !Number.isFinite(threshold)) {
      return {
        ruleId: rule.id,
        serviceId: rule.serviceId,
        status: "unknown",
        triggered: false,
        breached: false,
        muted: false,
        actual,
        threshold,
        reason: "Non-numeric metric value",
      };
    }

    const breached = rule.metric === "uptime" ? actual < threshold : actual > threshold;
    const muted = isMuted(rule, nowMs);
    const unit = rule.unit || (rule.metric === "uptime" ? "%" : "ms");

    if (breached && muted) {
      return {
        ruleId: rule.id,
        serviceId: rule.serviceId,
        status: "muted",
        triggered: false,
        breached: true,
        muted: true,
        severity: rule.severity || "warning",
        channel: rule.channel || "",
        actual,
        threshold,
        muteUntil: rule.muteUntil,
        reason: `Breached (${actual}${unit} vs ${rule.operator || (rule.metric === "uptime" ? "<" : ">")} ${threshold}${unit}) — muted until ${rule.muteUntil}`,
      };
    }

    if (breached) {
      return {
        ruleId: rule.id,
        serviceId: rule.serviceId,
        status: "firing",
        triggered: true,
        breached: true,
        muted: false,
        severity: rule.severity || "warning",
        channel: rule.channel || "",
        actual,
        threshold,
        reason: `${rule.metric === "uptime" ? "Uptime" : "p95"} ${actual}${unit} crossed ${threshold}${unit}`,
      };
    }

    return {
      ruleId: rule.id,
      serviceId: rule.serviceId,
      status: "ok",
      triggered: false,
      breached: false,
      muted: false,
      severity: rule.severity || "warning",
      channel: rule.channel || "",
      actual,
      threshold,
      reason: `Within threshold (${actual}${unit})`,
    };
  }

  function evaluateAll(rules, snapshots, nowMs = Date.now()) {
    const byService = new Map();
    for (const snap of snapshots || []) {
      if (snap && snap.serviceId) byService.set(snap.serviceId, snap);
    }
    const results = (rules || []).map(rule => evaluateRule(rule, byService.get(rule.serviceId), nowMs));
    return {
      results,
      firing: results.filter(r => r.status === "firing"),
      muted: results.filter(r => r.status === "muted"),
      ok: results.filter(r => r.status === "ok"),
    };
  }

  function buildWebhookPayload(rule, evaluation, { dryRun = true, nowIso = new Date().toISOString() } = {}) {
    return {
      event: "pulseboard.alert",
      dryRun: Boolean(dryRun),
      delivered: false,
      ruleId: rule.id,
      ruleName: rule.name,
      serviceId: rule.serviceId,
      serviceName: rule.serviceName || rule.serviceId,
      severity: rule.severity || "warning",
      channel: rule.channel || "ops-webhook:default",
      metric: rule.metric,
      actual: evaluation.actual,
      threshold: rule.threshold,
      status: evaluation.status,
      summary: evaluation.reason,
      timestamp: nowIso,
    };
  }

  const api = {
    DEFAULT_RULES,
    isMuted,
    evaluateRule,
    evaluateAll,
    buildWebhookPayload,
  };
  root.PulseAlerts = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
