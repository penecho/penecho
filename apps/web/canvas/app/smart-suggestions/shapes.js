// Straightening a drawn shape.
  // Replace rough strokes with exact shapes in the same ink colour and width.
  // This is one undoable canvas change.
  function applySmartShapeSnap(groups) {
    const usable = (groups || []).filter(group => group?.outline?.length >= 2 && group.strokes?.length);
    if (!usable.length) return false;
    for (const group of usable) {
      for (const record of group.strokes) {
        const erase = record.size + 3 / Math.max(0.03, state.scale);
        for (let index = 1; index < record.points.length; index++) stroke(record.points[index - 1], record.points[index], true, erase, true);
        if (record.points.length === 1) dot(record.points[0], true, erase, true);
        record.inputConsumed=true;
      }
    }
    for (const group of usable) {
      const record = group.strokes[0], size = record.size, color = record.color || state.inkColor;
      for (let index = 1; index < group.outline.length; index++) stroke(group.outline[index - 1], group.outline[index], false, size, false, color);
      if (group.head) for (let index = 1; index < group.head.length; index++) stroke(group.head[index - 1], group.head[index], false, size, false, color);
    }
    recomputeDirtyBounds();filterErasedDirtyHotspots();
    state.userRevision++;
    saveUserCanvasChange();
    requestCommittedInkRender();
    requestRender();
    return true;
  }
  // ---------- Shape tools ----------
  function startAssistShapeTool(kind) {
    if (!SMART_SUGGEST?.SHAPE_TOOLS.includes(kind)) return;
    if (state.mode !== "pen") setCanvasMode("pen");
    smartSuggest.shapeTool = { kind };
    assistToolsButton?.classList.add("active");
    assistToolsButton?.setAttribute("aria-pressed", "true");
    const bar = smartSuggest.bar;
    if (bar) { smartSuggest.bar = null; bar.element.remove(); cancelAnimationFrame(smartSuggest.frame); }
    renderAssist({ mode:"tool", kind, box:bar?.box || null });
  }
  function stopAssistShapeTool() {
    const active = Boolean(smartSuggest.shapeTool);
    smartSuggest.shapeTool = null;
    smartSuggest.shapeGesture?.preview?.remove();
    smartSuggest.shapeGesture = null;
    assistToolsButton?.classList.remove("active");
    assistToolsButton?.setAttribute("aria-pressed", "false");
    if (smartSuggest.bar?.mode === "tool") hideAssist("tool-stopped");
    if (active) assistRefresh("tool-stopped");
  }
  function assistShapeOutline(gesture, constrain) {
    const unit = 1 / Math.max(0.03, state.scale);
    return SMART_SUGGEST.shapeToolOutline(gesture.kind, gesture.start, gesture.end, { constrain, minSize:6 * unit, headMin:12 * unit, headMax:40 * unit });
  }
  function assistShapePreview(gesture, constrain) {
    const outline = assistShapeOutline(gesture, constrain) || [];
    const svg = gesture.preview;
    svg.textContent = "";
    for (const line of outline) {
      const polyline = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      polyline.setAttribute("points", line.map(point => `${(point.x * state.scale + state.panX).toFixed(1)},${(point.y * state.scale + state.panY).toFixed(1)}`).join(" "));
      polyline.setAttribute("stroke", state.inkColor);
      polyline.setAttribute("stroke-width", String(Math.max(1.5, state.pen)));
      svg.append(polyline);
    }
  }
  function assistShapePointerDown(event, point) {
    if (!smartSuggest.shapeTool || state.mode !== "pen" || !point || (event.pointerType === "mouse" && event.button !== 0)) return false;
    if (event.pointerType === "touch" && state.touches?.size > 1) return false;
    const preview = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    preview.setAttribute("class", "assist-shape-preview");
    preview.setAttribute("aria-hidden", "true");
    smartSuggestLayer.append(preview);
    smartSuggestLayer.hidden = false;
    smartSuggest.shapeGesture = { id:event.pointerId, kind:smartSuggest.shapeTool.kind, start:{ ...point }, end:{ ...point }, preview };
    supersedeActiveAI("user-input-started");
    clearTimeout(state.timer);
    state.timer = 0;
    try { event.target?.setPointerCapture?.(event.pointerId); } catch {}
    return true;
  }
  function assistShapePointerMove(event) {
    const gesture = smartSuggest.shapeGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    gesture.end = clientPoint(event);
    assistShapePreview(gesture, event.shiftKey);
    return true;
  }
  function assistShapePointerUp(event) {
    const gesture = smartSuggest.shapeGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    smartSuggest.shapeGesture = null;
    gesture.preview.remove();
    if (event.type === "pointercancel") return true;
    gesture.end = clientPoint(event);
    const outline = assistShapeOutline(gesture, event.shiftKey);
    if (!outline) return true;
    const size = logicalWidth(state.pen), color = state.inkColor;
    for (const line of outline) for (let index = 1; index < line.length; index++) stroke(line[index - 1], line[index], false, size, true, color);
    state.userRevision++;
    state.autoEligible = true;
    saveUserCanvasChange();
    requestCommittedInkRender();
    requestRender();
    // Tool shapes are exact. They still feed diagram/prototype predictions.
    for (const line of outline) {
      const xs = line.map(point => point.x), ys = line.map(point => point.y),
        box = { x:Math.min(...xs), y:Math.min(...ys), w:Math.max(...xs) - Math.min(...xs), h:Math.max(...ys) - Math.min(...ys) };
      smartSuggestRecordStroke({ id:smartSuggest.nextStrokeId++, points:line, size, color, box, at:performance.now(), historyEntry:state.history.at(-1), exact:true });
    }
    smartSuggestRecent(`drew ${gesture.kind}`);
    return true;
  }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && smartSuggest.shapeTool) stopAssistShapeTool();
    else if (event.key === "Escape" && ["suggest", "followup"].includes(smartSuggest.bar?.mode)
        && !smartSuggest.bar.target?.selection && !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) && !event.target?.isContentEditable) dismissAssist("escape");
  }, true);
  document.addEventListener("pointerdown", beginAssistDismissTap, true);
  document.addEventListener("pointermove", moveAssistDismissTap, true);
  // Bubble after Canvas pointerup so a mouse tap's dot cannot reopen the bar.
  document.addEventListener("pointerup", finishAssistDismissTap);
  document.addEventListener("pointercancel", finishAssistDismissTap, true);
  document.addEventListener("lostpointercapture", finishAssistDismissTap, true);
  document.addEventListener("pointerdown", beginAssistReopenTap, true);
  document.addEventListener("pointermove", moveAssistReopenPointer, true);
  document.addEventListener("pointerup", finishAssistReopenTap);
  document.addEventListener("pointercancel", finishAssistReopenTap, true);
  document.addEventListener("lostpointercapture", finishAssistReopenTap, true);
  assistToolsButton?.addEventListener("click", event => {
    event.stopPropagation();
    if (smartSuggest.bar?.mode === "tools") { hideAssist("tools-closed"); if (smartSuggest.shapeTool) renderAssist({ mode:"tool", kind:smartSuggest.shapeTool.kind }); return; }
    const cluster = smartSuggestCluster();
    renderAssist({ mode:"tools", box:cluster?.box || null, target:cluster ? { box:cluster.box, newBox:cluster.newBox, strokes:cluster.strokes } : null });
  });
  for (const button of document.querySelectorAll("[data-mode]")) button.addEventListener("click", () => { if (smartSuggest.shapeTool) stopAssistShapeTool(); });
  document.addEventListener("pointerdown", event => {
    if (smartSuggest.bar?.mode === "tools" && !smartSuggest.bar.element.contains(event.target) && !assistToolsButton?.contains(event.target)) {
      hideAssist("tools-outside");
      if (smartSuggest.shapeTool) renderAssist({ mode:"tool", kind:smartSuggest.shapeTool.kind });
    }
  });

  if (smartSuggestToggle) smartSuggestToggle.addEventListener("click", () => setSmartSuggestEnabled(!smartSuggest.enabled));
  syncSmartSuggestToggle();
  // Configuration and allowance checks are demand-driven. Nothing schedules a
  // fresh check simply because a previous status response was unavailable.
  let smartSuggestStatusSequence = 0, smartSuggestAccountSequence = 0;
  function invalidateSmartSuggestAvailability() {
    smartSuggestStatusSequence++;
    smartSuggest.availability.controller?.abort();
    clearTimeout(smartSuggest.availability.timeout);
    Object.assign(smartSuggest.availability, { pending:null, controller:null, checkedAt:0, nextAt:0, retryAfterAt:0, failures:0, authRequired:false });
  }
  function suggestionStatusRetryAfter(value, now) {
    if (!value) return 0;
    const seconds = Number(value), until = Number.isFinite(seconds) ? now + Math.max(0, seconds) * 1000 : Date.parse(value);
    return Number.isFinite(until) ? Math.max(now, until) : 0;
  }
  function refreshSmartSuggestAvailability({ force = false, reason = "manual" } = {}) {
    if (globalThis.PENECHO_CONFIG?.guestCanvas) return Promise.resolve();
    const explicit = force || reason === "manual" || reason === "input" && smartSuggest.enabled, availability = smartSuggest.availability, now = Date.now(),
      retryUnavailable = explicit && !smartSuggest.available;
    if (!SMART_SUGGEST || document.visibilityState === "hidden" || (!smartSuggest.enabled && !explicit && reason !== "init" && reason !== "account" && !(reason === "visible" && !availability.checkedAt))) return Promise.resolve();
    if (availability.pending) return availability.pending;
    // Due input and explicit controls recover cached failures immediately.
    // Concurrent checks coalesce; fresh successes and Retry-After stay shared.
    if (now < availability.retryAfterAt || !retryUnavailable && availability.checkedAt && now < availability.checkedAt + 1000
      || !explicit && (availability.authRequired || now < availability.nextAt)) return Promise.resolve();
    const sequence = ++smartSuggestStatusSequence, controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 7000);
    availability.controller = controller;
    availability.timeout = timeout;
    availability.checkedAt = now;
    const pending = fetch(suggestionApiPath("/status"), { credentials:"same-origin", signal:controller.signal,
      headers:authenticatedApiHeaders({ Accept:"application/json", ...(explicit ? { "X-PenEcho-Suggest-Refresh":"1" } : {}) }) })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (sequence !== smartSuggestStatusSequence || controller.signal.aborted) return;
        updateSuggestionAccess(data, { status:true });
        if (!response.ok || typeof data?.configured !== "boolean") throw Object.assign(new Error("Suggestion status is unavailable."), {
          status:response.ok ? 502 : response.status,
          retryAfterAt:suggestionStatusRetryAfter(response.headers?.get?.("Retry-After"), Date.now()),
        });
        const recovered = !smartSuggest.available;
        smartSuggest.available = data.configured;
        Object.assign(availability, { failures:0, authRequired:false, retryAfterAt:0, nextAt:Date.now() + (data.configured ? 30000 : 300000) });
        syncSmartSuggestToggle();
        assistRefresh("allowance");
        if (data.configured && recovered) { scheduleAssist(); if (typeof resumeWidgetAssistSuggestions === "function") resumeWidgetAssistSuggestions(); }
      })
      .catch(error => {
        if (sequence !== smartSuggestStatusSequence) return;
        smartSuggest.available = false;
        const status = Number(error?.status) || 0, transient = !status || status === 408 || status === 409 || status === 425 || status === 429 || status >= 500 && status !== 501;
        availability.authRequired = status === 401 || status === 403;
        availability.failures = transient ? availability.failures + 1 : 0;
        availability.retryAfterAt = Number(error?.retryAfterAt) || 0;
        const backoff = transient ? Math.min(60000, Math.max(5000, 5000 * 2 ** Math.min(availability.failures - 1, 4) * (0.8 + Math.random() * 0.4))) : 300000;
        availability.nextAt = Math.max(Date.now() + backoff, availability.retryAfterAt);
        assistRefresh("allowance");
      })
      .finally(() => {
        clearTimeout(timeout);
        if (availability.pending === pending) { availability.pending = null; availability.controller = null; }
      });
    availability.pending = pending;
    return pending;
  }
  void refreshSmartSuggestAvailability({ reason:"init" });
  window.addEventListener("focus", () => void refreshSmartSuggestAvailability({ reason:"focus" }));
  window.addEventListener("online", () => void refreshSmartSuggestAvailability({ reason:"online" }));
  window.addEventListener("penecho:settings-page", event => {
    if (event.detail?.page === "canvas" || event.detail?.page === "cloud") void refreshSmartSuggestAvailability({ force:true, reason:"settings" });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      // An offscreen timeout must not change this page's cached availability.
      if (smartSuggest.availability.pending) invalidateSmartSuggestAvailability();
      return;
    }
    void refreshSmartSuggestAvailability({ reason:"visible" });
    scheduleAssist();
    if (typeof resumeWidgetAssistSuggestions === "function") resumeWidgetAssistSuggestions();
  });
  // The line panel appears over the Canvas without resizing it, so a visible
  // floating shelf moves clear of it now instead of at its next render.
  let assistLinePanelOpen = document.body.classList.contains("project-lines-panel-open");
  new MutationObserver(() => {
    const open = document.body.classList.contains("project-lines-panel-open");
    if (open === assistLinePanelOpen) return;
    assistLinePanelOpen = open;
    positionAssist();
  }).observe(document.body, { attributes:true, attributeFilter:["class"] });
  const suggestionSpendingControl=document.querySelector("#suggestionSpendingControl");
  suggestionSpendingControl?.addEventListener("change",()=>void setSuggestionSpending(suggestionSpendingControl.querySelector("input[type=checkbox]").checked,Number(suggestionSpendingControl.querySelector("input[type=number]").value)).catch(()=>void refreshSmartSuggestAvailability()));
  window.addEventListener("penecho:cloud-account-changed", event => {
    if (event.detail?.changed === false) return;
    smartSuggestAccountSequence++;
    cancelSmartSuggest("account-changed");
    smartSuggest.sequence++;
    invalidateSmartSuggestAvailability();
    smartSuggest.available = false;
    smartSuggest.access = null;
    if (typeof cancelWidgetAssistSuggestions === "function") cancelWidgetAssistSuggestions();
    void refreshSmartSuggestAvailability({ force:true, reason:"account" });
  });
