"use strict";

(function initPulseMetrics(root) {
  // Baseline implementation: drops 1-sample windows to 0 and reads arrival order directly.
  function computeP95(samples) {
    if (!Array.isArray(samples) || samples.length < 2) return 0;
    const index = Math.min(samples.length - 1, Math.floor(samples.length * 0.95));
    const entry = samples[index];
    const value = entry && typeof entry === "object" ? entry.ms : entry;
    return Number.isFinite(Number(value)) ? Number(value) : 0;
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
