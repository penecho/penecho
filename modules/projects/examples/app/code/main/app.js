"use strict";

(function renderBaseline() {
  const data = window.PULSE_DATA;
  const metrics = window.PulseMetrics;
  if (!data || !metrics) return;

  const summaries = data.services.map(svc => ({
    service: svc,
    stats: metrics.summarizeService(svc),
  }));

  const degraded = summaries.filter(s => s.service.status === "degraded").length;
  const avgUptime = (summaries.reduce((sum, s) => sum + s.service.uptimePct, 0) / summaries.length).toFixed(2);
  const maxP95 = Math.max(...summaries.map(s => s.stats.p95Ms));

  document.getElementById("overallState").textContent = degraded
    ? `${degraded} service degraded · INC-418`
    : "All systems operational";
  document.getElementById("updatedStamp").textContent = data.updatedLabel;

  document.getElementById("summaryCards").innerHTML = [
    { label: "Monitored services", value: String(summaries.length) },
    { label: "Operational", value: `${summaries.length - degraded} / ${summaries.length}` },
    { label: "24h Avg Uptime", value: `${avgUptime}%` },
    { label: "Peak 5m p95", value: `${maxP95} ms` },
  ].map(card => `<div class="stat"><span>${card.label}</span><strong>${card.value}</strong></div>`).join("");

  const tbody = document.getElementById("serviceRows");
  tbody.innerHTML = summaries.map(({ service, stats }) => {
    const label = service.status === "degraded" ? "Degraded" : "Operational";
    const zeroCls = stats.p95Ms === 0 ? " zero" : "";
    return `<tr data-service="${service.id}">
      <td><span class="svc-name">${service.name}</span><span class="svc-owner">${service.owner}</span></td>
      <td>${service.region}</td>
      <td><span class="pill ${service.status}"><i></i>${label}</span></td>
      <td>${service.uptimePct.toFixed(2)}%</td>
      <td class="samples-tag">${service.windowLabel}</td>
      <td class="p95-cell${zeroCls}">${stats.p95Ms} ms</td>
    </tr>`;
  }).join("");
})();
