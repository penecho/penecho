"use strict";

(function initPulseDashboard(root) {
  const data = root.PULSE_DATA;
  const metrics = root.PulseMetrics;
  if (!data) return;

  let activeFilter = "all";
  let selectedId = null;
  const acknowledged = new Set();

  function getServiceP95(service) {
    if (metrics && typeof metrics.computeP95 === "function") {
      const sampleSet = Array.isArray(service.rolling24hSamples) && service.rolling24hSamples.length
        ? service.rolling24hSamples
        : service.latestWindowSamples;
      return metrics.computeP95(sampleSet);
    }
    return Math.max(...(service.rolling24hSamples || [0]));
  }

  function filteredServices() {
    if (activeFilter === "degraded") return data.services.filter(s => s.status === "degraded");
    if (activeFilter === "operational") return data.services.filter(s => s.status === "operational");
    return data.services;
  }

  function renderHeader() {
    const degradedList = data.services.filter(s => s.status === "degraded");
    const btn = document.getElementById("activeIncidentBtn");
    if (degradedList.length) {
      const lead = degradedList[0];
      const inc = lead.incidents[0];
      btn.className = "incident-pill";
      btn.innerHTML = `<i></i>${inc ? inc.id : "Degraded"} · ${lead.name}`;
      btn.onclick = () => openDrawer(lead.id);
    } else {
      btn.className = "incident-pill ok";
      btn.innerHTML = "<i></i>All systems operational";
      btn.onclick = () => openDrawer(data.services[0].id);
    }

    document.getElementById("heroSub").textContent = degradedList.length
      ? `${data.services.length - degradedList.length}/${data.services.length} services operational · ${degradedList.length} active incident under investigation`
      : `All ${data.services.length} production services within SLA`;
    document.getElementById("updatedMeta").textContent = data.updatedLabel;
  }

  function renderKpis() {
    const services = data.services;
    const degraded = services.filter(s => s.status === "degraded").length;
    const avgUptime = (services.reduce((acc, s) => acc + s.uptimePct, 0) / services.length).toFixed(2);
    const peakP95 = Math.max(...services.map(getServiceP95));
    const activeInc = services.reduce((n, s) => n + s.incidents.filter(i => i.state !== "resolved").length, 0);

    document.getElementById("kpiStrip").innerHTML = [
      { label: "Global 24h Uptime", value: `${avgUptime}%`, note: "SLA target 99.90%" },
      { label: "Peak Service p95", value: `${peakP95} ms`, note: "Billing Webhook elevated" },
      { label: "Active Incidents", value: String(activeInc), note: activeInc ? "INC-418 investigating" : "Zero open incidents" },
      { label: "Monitored Services", value: `${services.length - degraded}/${services.length}`, note: "Operational now" },
    ].map(k => `<div class="kpi"><small>${k.label}</small><strong>${k.value}</strong><em>${k.note}</em></div>`).join("");
  }

  function renderFilters() {
    const counts = {
      all: data.services.length,
      degraded: data.services.filter(s => s.status === "degraded").length,
      operational: data.services.filter(s => s.status === "operational").length,
    };
    const items = [
      { id: "all", label: "All", count: counts.all },
      { id: "degraded", label: "Degraded", count: counts.degraded },
      { id: "operational", label: "Operational", count: counts.operational },
    ];
    const host = document.getElementById("filterPills");
    host.innerHTML = items.map(item => `
      <button class="pill-btn" type="button" role="tab" data-filter="${item.id}" aria-selected="${activeFilter === item.id}">
        <span>${item.label}</span><em>${item.count}</em>
      </button>`).join("");
    host.querySelectorAll("button").forEach(btn => {
      btn.addEventListener("click", () => {
        activeFilter = btn.dataset.filter;
        renderFilters();
        renderServices();
      });
    });
  }

  function renderServices() {
    const host = document.getElementById("serviceList");
    const list = filteredServices();
    host.innerHTML = list.map(svc => {
      const p95 = getServiceP95(svc);
      const degraded = svc.status === "degraded";
      const bars = svc.uptime24h.map(bucket =>
        `<span class="bar ${bucket.state === "degraded" ? "degraded" : ""}" title="${bucket.hour} · ${bucket.p95Ms} ms · ${bucket.note}"></span>`
      ).join("");
      return `<button class="svc-row" type="button" role="listitem" data-service="${svc.id}" aria-current="${selectedId === svc.id}">
        <div class="svc-id">
          <span class="svc-title"><i class="dot ${degraded ? "degraded" : ""}"></i>${svc.name}</span>
          <span class="svc-meta">${svc.region} · ${svc.owner}</span>
        </div>
        <div class="strip-wrap" aria-label="24-hour uptime strip">
          <div class="strip">${bars}</div>
          <div class="strip-foot"><span>24h ago</span><span>${svc.uptimePct.toFixed(2)}% uptime</span><span>Now</span></div>
        </div>
        <div class="metric ${p95 >= 400 ? "hot" : ""}">
          <strong>${p95} ms</strong>
          <span>p95 latency</span>
        </div>
        <div class="metric">
          <strong>${svc.slaPct.toFixed(2)}%</strong>
          <span>SLA target</span>
        </div>
        <span class="state-tag ${degraded ? "degraded" : ""}">${degraded ? "Degraded" : "Operational"}</span>
      </button>`;
    }).join("");

    host.querySelectorAll(".svc-row").forEach(row => {
      row.addEventListener("click", () => openDrawer(row.dataset.service));
    });
  }

  function openDrawer(serviceId) {
    const svc = data.services.find(s => s.id === serviceId);
    if (!svc) return;
    selectedId = svc.id;
    renderServices();

    const p95 = getServiceP95(svc);
    const inc = svc.incidents[0] || null;
    const isAck = inc && acknowledged.has(inc.id);
    const drawer = document.getElementById("incidentDrawer");
    drawer.innerHTML = `
      <div class="dr-head">
        <code>${svc.id} · ${svc.region}</code>
        <button class="close-btn" type="button" id="closeDrawerBtn" aria-label="Close details">×</button>
      </div>
      <div class="dr-body">
        <div>
          <h2>${svc.name}</h2>
          <p class="sub">${svc.owner} · ${svc.status === "degraded" ? "Degraded performance" : "Operating within SLA"}</p>
        </div>
        <div class="dr-facts">
          <div class="fact"><small>24h Uptime</small><strong>${svc.uptimePct.toFixed(2)}%</strong></div>
          <div class="fact"><small>Current p95</small><strong>${p95} ms</strong></div>
          <div class="fact"><small>SLA Target</small><strong>${svc.slaPct.toFixed(2)}%</strong></div>
          <div class="fact"><small>Window</small><strong>${svc.windowLabel}</strong></div>
        </div>
        ${inc ? `
          <div class="inc-card">
            <div class="inc-top">
              <span class="inc-id">${inc.id} · ${isAck ? "ACKNOWLEDGED" : inc.state.toUpperCase()}</span>
              <span class="svc-meta">${inc.startedAt} (${inc.duration})</span>
            </div>
            <strong>${inc.title}</strong>
            <p>${inc.summary}</p>
            <div class="inc-actions">
              <button class="btn-primary" type="button" id="ackIncidentBtn">${isAck ? "Acknowledged" : "Acknowledge incident"}</button>
            </div>
          </div>
          <ul class="timeline">
            ${inc.updates.map(u => `<li><div class="tl-meta"><span>${u.author}</span><span>${u.at}</span></div>${u.text}</li>`).join("")}
          </ul>
        ` : `<div class="inc-card"><strong>No recent incidents</strong><p>All 24 hourly probe windows passed SLA thresholds with zero dropped requests.</p></div>`}
      </div>`;

    drawer.hidden = false;
    document.getElementById("drawerBackdrop").hidden = false;
    document.getElementById("closeDrawerBtn").addEventListener("click", closeDrawer);
    const ackBtn = document.getElementById("ackIncidentBtn");
    if (ackBtn && inc) {
      ackBtn.addEventListener("click", () => {
        if (acknowledged.has(inc.id)) acknowledged.delete(inc.id);
        else acknowledged.add(inc.id);
        openDrawer(svc.id);
      });
    }
  }

  function closeDrawer() {
    selectedId = null;
    document.getElementById("incidentDrawer").hidden = true;
    document.getElementById("drawerBackdrop").hidden = true;
    renderServices();
  }

  document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);

  document.querySelectorAll(".palette-seg button").forEach(btn => {
    btn.addEventListener("click", () => {
      document.documentElement.dataset.palette = btn.dataset.theme;
      document.querySelectorAll(".palette-seg button").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    });
  });

  document.addEventListener("keydown", event => {
    if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (event.key === "1") { activeFilter = "all"; renderFilters(); renderServices(); }
    else if (event.key === "2") { activeFilter = "degraded"; renderFilters(); renderServices(); }
    else if (event.key === "3") { activeFilter = "operational"; renderFilters(); renderServices(); }
    else if (event.key === "Escape") { closeDrawer(); }
  });

  renderHeader();
  renderKpis();
  renderFilters();
  renderServices();

  root.PulseDashboard = {
    getServices: () => data.services,
    getServiceP95,
    openDrawer,
    closeDrawer,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
