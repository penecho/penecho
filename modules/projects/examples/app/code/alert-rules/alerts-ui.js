"use strict";

(function initPulseAlertsUI(root) {
  const alerts = root.PulseAlerts;
  const dashboard = root.PulseDashboard;
  if (!alerts || !dashboard) return;

  const rules = alerts.DEFAULT_RULES.map(rule => ({ ...rule }));
  let drawerOpen = false;
  let lastDryRun = null;

  function snapshots() {
    return dashboard.getServices().map(svc => ({
      serviceId: svc.id,
      p95Ms: dashboard.getServiceP95(svc),
      uptimePct: svc.uptimePct,
    }));
  }

  function refreshTrigger(summary) {
    const btn = document.getElementById("alertRulesBtn");
    if (!btn) return;
    const count = summary.firing.length;
    btn.className = `rules-btn ${count ? "has-firing" : ""}`;
    btn.innerHTML = `<span>Alert rules</span><em>${count ? `${count} firing` : `${summary.muted.length ? `${summary.muted.length} muted` : "All ok"}`}</em>`;
  }

  function renderDrawer() {
    const nowMs = Date.now();
    const summary = alerts.evaluateAll(rules, snapshots(), nowMs);
    refreshTrigger(summary);

    const drawer = document.getElementById("alertDrawer");
    const backdrop = document.getElementById("alertBackdrop");
    if (!drawer || !backdrop) return;
    if (!drawerOpen) {
      drawer.hidden = true;
      backdrop.hidden = true;
      return;
    }

    const cards = rules.map((rule, idx) => {
      const ev = summary.results[idx];
      const muted = ev.muted;
      return `<article class="rule-card" data-rule="${rule.id}">
        <div class="rule-top">
          <div>
            <strong>${rule.name}</strong>
            <span class="svc-meta">${rule.serviceName} · ${rule.channel}</span>
          </div>
          <span class="rule-badge ${ev.status}">${ev.status.toUpperCase()}</span>
        </div>
        <div class="rule-controls">
          <label class="thresh-box">
            <span>${rule.metric === "uptime" ? "Uptime <" : "p95 >"}</span>
            <input type="number" step="${rule.metric === "uptime" ? "0.01" : "10"}" value="${rule.threshold}" data-thresh="${rule.id}" aria-label="${rule.name} threshold">
            <em>${rule.unit}</em>
          </label>
          <span class="rule-actual">Now: <b>${ev.actual}${rule.unit}</b></span>
        </div>
        <div class="rule-actions">
          <button type="button" class="btn-ghost" data-mute="${rule.id}">${muted ? "Unmute rule" : "Mute 1h"}</button>
          <button type="button" class="btn-primary" data-dryrun="${rule.id}">Dry-run webhook</button>
        </div>
      </article>`;
    }).join("");

    drawer.innerHTML = `
      <div class="dr-head">
        <code>Alert rules · ${summary.firing.length} firing · ${summary.muted.length} muted</code>
        <button class="close-btn" type="button" id="closeAlertsBtn" aria-label="Close alert rules">×</button>
      </div>
      <div class="dr-body">
        <div>
          <h2>Alert rules &amp; dry-run webhook</h2>
          <p class="sub">Adjust p95 or SLA thresholds, test mute windows, and preview webhook payloads without paging on-call.</p>
        </div>
        <div class="rule-stack">${cards}</div>
        ${lastDryRun ? `
          <section class="dryrun-box" aria-label="Dry-run webhook preview">
            <div class="dryrun-head">
              <strong>Dry-run webhook payload</strong>
              <span class="rule-badge ok">Simulated · 0 network calls</span>
            </div>
            <pre class="dryrun-json">${JSON.stringify(lastDryRun, null, 2)}</pre>
          </section>` : ""}
      </div>`;

    drawer.hidden = false;
    backdrop.hidden = false;

    document.getElementById("closeAlertsBtn").addEventListener("click", closeAlerts);
    drawer.querySelectorAll("[data-thresh]").forEach(input => {
      input.addEventListener("change", () => {
        const target = rules.find(r => r.id === input.dataset.thresh);
        const val = Number(input.value);
        if (target && Number.isFinite(val)) {
          target.threshold = val;
          renderDrawer();
        }
      });
    });
    drawer.querySelectorAll("[data-mute]").forEach(btn => {
      btn.addEventListener("click", () => {
        const target = rules.find(r => r.id === btn.dataset.mute);
        if (!target) return;
        target.muteUntil = alerts.isMuted(target, Date.now())
          ? null
          : new Date(Date.now() + 3600 * 1000).toISOString();
        renderDrawer();
      });
    });
    drawer.querySelectorAll("[data-dryrun]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = rules.findIndex(r => r.id === btn.dataset.dryrun);
        if (idx < 0) return;
        const fresh = alerts.evaluateAll(rules, snapshots(), Date.now());
        lastDryRun = alerts.buildWebhookPayload(rules[idx], fresh.results[idx], { dryRun: true });
        renderDrawer();
      });
    });
  }

  function openAlerts() {
    dashboard.closeDrawer();
    drawerOpen = true;
    renderDrawer();
  }

  function closeAlerts() {
    drawerOpen = false;
    renderDrawer();
  }

  const trigger = document.getElementById("alertRulesBtn");
  if (trigger) trigger.addEventListener("click", openAlerts);
  const backdrop = document.getElementById("alertBackdrop");
  if (backdrop) backdrop.addEventListener("click", closeAlerts);

  document.addEventListener("keydown", event => {
    if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (event.key.toLowerCase() === "a") openAlerts();
    else if (event.key === "Escape" && drawerOpen) closeAlerts();
  });

  renderDrawer();
  root.PulseAlertsUI = { openAlerts, closeAlerts };
})(typeof globalThis !== "undefined" ? globalThis : window);
