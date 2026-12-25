"use strict";

(function initPulseMetrics(root) {
  function extractLatency(entry) {
    const value = entry && typeof entry === "object" ? entry.ms : entry;
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  // Copies and numerically sorts valid latency samples before taking the 95th percentile rank,
  // preserving single-sample sparse buckets and never mutating caller arrays.
  function computeP95(samples) {
    if (!Array.isArray(samples) || samples.length === 0) return 0;
    const sorted = [];
    for (const entry of samples) {
      const ms = extractLatency(entry);
      if (ms !== null) sorted.push(ms);
    }
    if (sorted.length === 0) return 0;
    sorted.sort((a, b) => a - b);
    const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1));
    return sorted[index];
  }

  function computeUptime(hours) {
    if (!Array.isArray(hours) || hours.length === 0) return 100;
    const healthy = hours.filter(h => h.state === "operational").length;
    return Number(((healthy / hours.length) * 100).toFixed(2));
  }

  function summarizeService(service) {
    const p95Ms = computeP95(service.latestWindowSamples);
    const sampleCount = Array.isArray(service.latestWindowSamples) ? service.latestWindowSamples.length : 0;
    return {
      id: service.id,
      name: service.name,
      status: service.status,
      p95Ms,
      sampleCount,
      uptimePct: service.uptimePct,
    };
  }

  const api = { computeP95, computeUptime, summarizeService };
  root.PulseMetrics = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
