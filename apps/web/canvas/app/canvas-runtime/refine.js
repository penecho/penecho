// Writing on a Widget to have it changed.
  function latchWidgetRefineCandidate(input, kind = "stroke") {
    if (state.widgetRefineCandidate || state.pending || state.pendingWidget || state.pendingWidgetReplacement) return state.widgetRefineCandidate;
    const candidates = [];
    for (const widget of visibleWidgets()) {
      if (!widget.shell || widget.renderActive === false || widget.pending) continue;
      const dirty = kind === "text-box"
        ? boxWidgetProximity(widget, textBoxBox(input))
        : kind === "box"
          ? boxWidgetProximity(widget, input)
          : strokeWidgetProximity(widget, input);
      if (!dirty) continue;
      candidates.push({
        widget,
        widgetId:widget.id,
        instructionMode:"nearby-dirty",
        hintKey:"widgetRefineNearbyHint",
        hintUntil:Date.now() + WIDGET_REFINE_HINT_MS,
        distance:dirty.distance,
        hits:dirty.hits,
      });
    }
    candidates.sort((a, b) => a.distance - b.distance || b.hits - a.hits || state.widgets.indexOf(b.widget) - state.widgets.indexOf(a.widget));
    state.widgetRefineCandidate = candidates[0] || null;
    if (state.widgetRefineCandidate) {
      scheduleWidgetRefineHintRender();
      requestInteractionLayerRender();
      showWidgetHeader(state.widgetRefineCandidate.widget, WIDGET_HEADER_MARKS_TOKEN);
    }
    return state.widgetRefineCandidate;
  }
  function relatchWidgetRefineCandidateFromDirty() {
    clearWidgetRefineCandidate();
    if (state.hotspotTrail.length) {
      const strokeCandidate = latchWidgetRefineCandidate({
        trail:state.hotspotTrail,
        last:state.hotspotTrail.at(-1),
        erase:false,
      });
      if (strokeCandidate) return strokeCandidate;
    }
    for (const id of state.dirtyTextBoxIds) {
      const item = state.textBoxes.find((candidate) => candidate.id === id);
      if (item && latchWidgetRefineCandidate(item, "text-box")) return state.widgetRefineCandidate;
    }
    for (const id of state.dirtyImageIds) {
      const item = state.images.find((candidate) => candidate.id === id);
      if (item && latchWidgetRefineCandidate(imageBox(item), "box")) return state.widgetRefineCandidate;
    }
    return null;
  }
  function currentWidgetRefineCandidate() {
    const candidate = state.widgetRefineCandidate;
    if (!candidate) return null;
    if (!validWidgetRefineCandidate(candidate)) {
      state.widgetRefineCandidate = null;
      return null;
    }
    return candidate;
  }
  function currentWidgetRefineHoverCandidate() {
    const candidate = state.widgetRefineHoverCandidate;
    if (!candidate) return null;
    if (!validWidgetRefineCandidate(candidate) || candidate.expiresAt && candidate.expiresAt <= Date.now()) {
      clearWidgetRefineHoverCandidate();
      return null;
    }
    return candidate;
  }
  function viewportHasWidgetRefineInput() {
    return Boolean(state.dirty);
  }
  function selectedWidgetRefineCandidate(widget, persistentCandidate, hoverCandidate) {
    if (!widget || activeWidgetRefinement()) return null;
    if (persistentCandidate?.widget === widget) return persistentCandidate;
    if (hoverCandidate?.widget === widget) return hoverCandidate;
    const hasDirty = viewportHasWidgetRefineInput();
    return {
      widget,
      widgetId:widget.id,
      instructionMode:hasDirty ? "viewport-dirty" : "implicit-polish",
      hintKey:hasDirty ? "widgetRefineViewportHint" : "widgetRefineNoInputHint",
      hintUntil:0,
      expiresAt:0,
    };
  }
  function widgetAtRefinePoint(point) {
    if (!point || !valid(point)) return null;
    const widgets = visibleWidgets();
    for (let index = widgets.length - 1; index >= 0; index--) {
      const widget = widgets[index], box = widgetBox(widget);
      if (widget.shell && widget.renderActive !== false && point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return widget;
    }
    return null;
  }
  function scheduleWidgetRefineHoverClear() {
    const candidate = currentWidgetRefineHoverCandidate();
    if (!candidate || state.widgetRefineHoverTimer || widgetRefineHintHovered(candidate)) return;
    candidate.expiresAt = Date.now() + WIDGET_REFINE_HOVER_GRACE_MS;
    state.widgetRefineHoverTimer = setTimeout(() => {
      state.widgetRefineHoverTimer = 0;
      if (widgetRefineHintHovered(candidate)) return;
      if (state.widgetRefineHoverCandidate === candidate) state.widgetRefineHoverCandidate = null;
      scheduleWidgetRefineHintRender();
      requestInteractionLayerRender();
    }, WIDGET_REFINE_HOVER_GRACE_MS);
  }
  function setWidgetRefineHoverCandidate(widget, showHint = true) {
    if (!widget || activeWidgetRefinement()) return null;
    const hasDirty = viewportHasWidgetRefineInput();
    clearTimeout(state.widgetRefineHoverTimer);
    state.widgetRefineHoverTimer = 0;
    let candidate = state.widgetRefineHoverCandidate;
    if (!candidate || candidate.widget !== widget || candidate.hasDirty !== hasDirty) candidate = {
      widget,
      widgetId:widget.id,
      hasDirty,
      instructionMode:hasDirty ? "viewport-dirty" : "implicit-polish",
      hintKey:hasDirty ? "widgetRefineViewportHint" : "widgetRefineNoInputHint",
      hintUntil:showHint ? Date.now() + WIDGET_REFINE_HINT_MS : 0,
      expiresAt:0,
    };
    candidate.expiresAt = 0;
    state.widgetRefineHoverCandidate = candidate;
    return candidate;
  }
  function beginWidgetRefineTouch(pointerId, widget) {
    if (!pointerId || !widget || state.mode !== "pen") return null;
    const candidate = setWidgetRefineHoverCandidate(widget, false);
    if (!candidate) return null;
    widgetRefineTouchCandidates.set(pointerId, candidate);
    state.widgetRefineHoveredWidgetId = widget.id;
    scheduleWidgetRefineHintRender();
    requestInteractionLayerRender();
    return candidate;
  }
  function finishWidgetRefineTouch(pointerId) {
    const candidate = widgetRefineTouchCandidates.get(pointerId);
    if (!candidate) return;
    widgetRefineTouchCandidates.delete(pointerId);
    if (![...widgetRefineTouchCandidates.values()].some(item => item.widgetId === candidate.widgetId)
      && state.widgetRefineHoveredWidgetId === candidate.widgetId) state.widgetRefineHoveredWidgetId = null;
    if (state.widgetRefineHoverCandidate === candidate) scheduleWidgetRefineHoverClear();
    scheduleWidgetRefineHintRender();
    requestInteractionLayerRender();
  }
  // Hover reveals the Widget header, never an AI action. A short dwell keeps
  // headers from flashing while the pointer crosses the canvas; leaving waits
  // briefly so the pointer can travel up into the header.
  // Hand shows a Widget's header only after a plain click or tap on it.
  function widgetHeaderHoverAllowed() {
    return !state.viewMode && !state.spacePan && !state.drawing && !state.interactingWidgetId && !state.pendingWidget
      && ["pen", "select"].includes(state.mode) && !state.widgetGesture && !state.imageGesture && !state.selectionGesture;
  }
  function widgetHeaderPassive(record) {
    return Boolean(record) && [...(record.holds || [])].every(token => token === WIDGET_HEADER_HOVER_TOKEN || token === WIDGET_HEADER_MARKS_TOKEN);
  }
  function widgetHeaderBridgeRect(header, body) {
    const left = Math.max(header.left, body.left),
      right = Math.min(header.left + header.width, body.left + body.width),
      top = header.top + header.height,
      bottom = body.top;
    return right > left && bottom > top ? { left, right, top, bottom, width:right - left, height:bottom - top } : null;
  }
  function widgetAtHeaderPoint(point) {
    if (!point || !valid(point)) return null;
    const record = state.handToolbarTargets.get(state.handToolbarActiveKey),
      widget = record?.kind === "widget" && record.expanded && !record.hiding ? handToolbarObject(record) : null,
      header = widget && objectChromeButtons.get(`widget:${widget.id}:toolbar`);
    if (header?.isConnected && widget.shell && widget.renderActive !== false && !widget.hiddenForReplacement) {
      // syncSelectedWidgetMaterial raises this Widget while its header is shown.
      // Its body, header and the invisible bridge across their visual gap all
      // belong to this Widget. Rendered bounds account for wrapping and zoom.
      const box = widgetBox(widget);
      if (point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return widget;
      const rect = canvasElementLayoutRect(header),
        x = state.panX + point.x * state.scale,
        y = state.panY + point.y * state.scale;
      if (rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return widget;
      const bridge = rect && widgetHeaderBridgeRect(rect, screenObjectBox(box));
      if (bridge && x >= bridge.left && x <= bridge.right && y >= bridge.top && y <= bridge.bottom) return widget;
    }
    return widgetAtRefinePoint(point);
  }
  function updateWidgetRefinePointer(point) {
    state.widgetRefinePointer = point && valid(point) ? point : null;
    const widget = state.widgetRefinePointer && widgetHeaderHoverAllowed() ? widgetAtHeaderPoint(state.widgetRefinePointer) : null,
      previousHoverId = state.widgetRefineHoveredWidgetId;
    state.widgetRefineHoveredWidgetId = widget?.id || null;
    if (previousHoverId !== state.widgetRefineHoveredWidgetId) scheduleWidgetRefineHintRender();
    if (widget) {
      clearTimeout(state.widgetHeaderLeaveTimer);
      state.widgetHeaderLeaveTimer = 0;
      if (state.widgetHeaderHoverId === widget.id || state.widgetHeaderPendingId === widget.id) return;
      clearTimeout(state.widgetHeaderHoverTimer);
      state.widgetHeaderPendingId = widget.id;
      state.widgetHeaderHoverTimer = setTimeout(() => {
        state.widgetHeaderHoverTimer = 0;
        state.widgetHeaderPendingId = null;
        const current = state.widgetRefinePointer && widgetHeaderHoverAllowed() ? widgetAtHeaderPoint(state.widgetRefinePointer) : null;
        if (current === widget) showWidgetHeader(widget, WIDGET_HEADER_HOVER_TOKEN);
      }, state.widgetHeaderHoverId ? 0 : WIDGET_HEADER_HOVER_DELAY_MS);
      return;
    }
    clearTimeout(state.widgetHeaderHoverTimer);
    state.widgetHeaderHoverTimer = 0;
    state.widgetHeaderPendingId = null;
    scheduleWidgetHeaderLeave();
  }
  function scheduleWidgetHeaderLeave(delay = WIDGET_HEADER_LEAVE_MS) {
    if (!state.widgetHeaderHoverId || state.widgetHeaderLeaveTimer) return;
    state.widgetHeaderLeaveTimer = setTimeout(() => {
      state.widgetHeaderLeaveTimer = 0;
      const id = state.widgetHeaderHoverId,
        record = id ? state.handToolbarTargets.get(handToolbarKey("widget", id)) : null;
      if (!id || state.widgetRefineHoveredWidgetId === id) return;
      // The pointer is resting on the header itself: check again shortly.
      if ([...(record?.holds || [])].some(token => token.startsWith("chrome-hover:"))) {
        scheduleWidgetHeaderLeave(400);
        return;
      }
      releaseWidgetHeaderToken(id, WIDGET_HEADER_HOVER_TOKEN);
    }, delay);
  }
  // Shows the header of one Widget for a passive reason (hover, touch or marks).
  // A deliberate selection (click, drag, keyboard focus, open panel) owns the
  // header; passive reasons never steal it from another object.
  function showWidgetHeader(widget, token = WIDGET_HEADER_HOVER_TOKEN) {
    if (!widget || !state.widgets.includes(widget) || widget.pending || widget.hiddenForReplacement || !widgetHeaderHoverAllowed() && token === WIDGET_HEADER_HOVER_TOKEN) return false;
    const key = handToolbarKey("widget", widget.id),
      activeKey = state.handToolbarActiveKey,
      activeRecord = activeKey ? state.handToolbarTargets.get(activeKey) : null;
    if (activeKey && activeKey !== key && activeRecord && !widgetHeaderPassive(activeRecord)) return false;
    const ensured = ensureHandToolbarRecord("widget", widget);
    if (!ensured) return false;
    for (const [otherKey, record] of [...state.handToolbarTargets]) {
      if (otherKey !== ensured.key && widgetHeaderPassive(record)) finishHandToolbarHide(otherKey);
    }
    if (!(ensured.record.holds instanceof Set)) ensured.record.holds = new Set();
    if (token) ensured.record.holds.add(token);
    ensured.record.expanded = true;
    ensured.record.expiresAt = Date.now() + HAND_OBJECT_TOOLBAR_VISIBLE_MS;
    ensured.record.hiding = false;
    ensured.record.hideAt = 0;
    state.handToolbarActiveKey = ensured.key;
    if (token === WIDGET_HEADER_HOVER_TOKEN) state.widgetHeaderHoverId = widget.id;
    scheduleHandObjectToolbarTick();
    requestInteractionLayerRender();
    return true;
  }
  function releaseWidgetHeaderToken(widgetId, token) {
    if (token === WIDGET_HEADER_HOVER_TOKEN && state.widgetHeaderHoverId === widgetId) state.widgetHeaderHoverId = null;
    if (!widgetId) return false;
    const key = handToolbarKey("widget", widgetId),
      record = state.handToolbarTargets.get(key);
    if (!record) return false;
    record.holds?.delete(token);
    const heldOpen = [...(record.holds || [])].some(item => !item.startsWith("chrome-focus:"))
      || state.widgetEdit?.id === widgetId || state.widgetRefineConfirmation?.widgetId === widgetId;
    if (!heldOpen) hideHandObjectToolbar({ key });
    return true;
  }
  function widgetHeaderRefineCandidate(widget) {
    const candidate = [currentWidgetRefineCandidate(), currentWidgetRefineHoverCandidate()].find(item => item?.widget === widget);
    if (candidate) return candidate;
    const hasDirty = viewportHasWidgetRefineInput();
    return {
      widget,
      widgetId:widget.id,
      instructionMode:hasDirty ? "viewport-dirty" : "implicit-polish",
      hintKey:"widgetRefineHint",
      hintUntil:0,
      expiresAt:0,
    };
  }
  function refreshWidgetRefineHoverCandidate() {
    updateWidgetRefinePointer(state.widgetRefinePointer);
  }
  function objectChromeAnchor(element) {
    if (!element?.getBoundingClientRect) return null;
    const rect = canvasElementLayoutRect(element),
      anchor = rect && { x:rect.left, y:rect.top, width:rect.width, height:rect.height };
    if (!anchor) return null;
    return Object.values(anchor).every(Number.isFinite) && anchor.width > 0 && anchor.height > 0 ? anchor : null;
  }
  function beginWidgetRefineConfirmation(candidate, anchor = null) {
    if (!validWidgetRefineCandidate(candidate) || activeWidgetRefinement()) return false;
    const dirtyBox = state.dirty ? { ...state.dirty } : null,
      hasDirty = Boolean(dirtyBox);
    clearTimeout(state.timer);
    state.timer = 0;
    cancelWidgetAssistSuggestions();
    state.widgetRefineConfirmation = {
      candidate,
      widget:candidate.widget,
      widgetId:candidate.widgetId,
      anchor:anchor ? { ...anchor } : null,
      dirtyBox:dirtyBox ? { ...dirtyBox } : null,
      hasDirty,
      instructionMode:hasDirty
        ? candidate.instructionMode === "nearby-dirty" ? "nearby-dirty" : "viewport-dirty"
        : "implicit-polish",
    };
    state.widgetRefineButtonHoverId = null;
    const record = state.handToolbarTargets.get(handToolbarKey("widget", candidate.widgetId));
    if (record) {
      if (!(record.holds instanceof Set)) record.holds = new Set();
      record.holds.add(WIDGET_REFINE_PANEL_TOKEN);
    }
    // One surface at a time: the ink Assist bar steps aside for the panel.
    if (typeof hideSmartSuggestions === "function") hideSmartSuggestions("widget-refine-panel");
    requestInteractionLayerRender();
    void requestWidgetAssistSuggestions(candidate.widget);
    return true;
  }
  // Closing the Refine panel keeps any latched marks: they stay available
  // from the header badge until new ink replaces them.
  function cancelWidgetRefineConfirmation() {
    const confirmation = state.widgetRefineConfirmation;
    if (!confirmation) return false;
    state.widgetRefineConfirmation = null;
    cancelWidgetAssistSuggestions();
    releaseWidgetHeaderToken(confirmation.widgetId, WIDGET_REFINE_PANEL_TOKEN);
    requestInteractionLayerRender();
    if (state.auto && state.dirty && state.autoEligible && !currentWidgetRefineCandidate()) schedule(state.autoDelayMs);
    return true;
  }
  function confirmWidgetRefinement(options) {
    options ||= {};
    const confirmation = currentWidgetRefineConfirmation();
    if (!confirmation) return false;
    state.widgetRefineConfirmation = null;
    cancelWidgetAssistSuggestions();
    releaseWidgetHeaderToken(confirmation.widgetId, WIDGET_REFINE_PANEL_TOKEN);
    triggerWidgetRefineClickPulse(confirmation.widgetId);
    return requestWidgetRefinement(confirmation.widget, options.instructionMode || confirmation.instructionMode, options);
  }
