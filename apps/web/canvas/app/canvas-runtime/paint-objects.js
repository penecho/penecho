// Painting the outlines around objects.
  function drawSelectedAnimation(context) {
    const selected = pluginEnabled("animation") && animationEditChromeVisible() ? selectedAnimation() : null;
    if (!selected) return;
    const box = animationBox(selected),
      unit = 1 / state.scale,
      handle = 14 * unit;
    context.save();
    context.strokeStyle = "#2679b8";
    context.lineWidth = 2 * unit;
    context.beginPath();
    drawResizeHandle(context, box, handle);
    context.moveTo(box.x + box.w + handle * 0.08, box.y + box.h / 2 - handle * 0.48);
    context.lineTo(box.x + box.w + handle * 0.08, box.y + box.h / 2 + handle * 0.48);
    context.moveTo(box.x + box.w / 2 - handle * 0.48, box.y + box.h + handle * 0.08);
    context.lineTo(box.x + box.w / 2 + handle * 0.48, box.y + box.h + handle * 0.08);
    context.stroke();
    context.restore();
  }
  function drawHandObjectToolbarOutlines(context) {
    if (!["select", "hand", "pen"].includes(state.mode) || !state.handToolbarTargets.size) return;
    const unit = 1 / state.scale;
    context.save();
    context.lineWidth = unit;
    for (const record of state.handToolbarTargets.values()) {
      if (!record.expanded || record.kind === "widget") continue;
      const object = handToolbarObject(record),
        box = object && (record.kind === "image" ? imageBox(object)
          : record.kind === "animation" ? animationBox(object)
          : record.kind === "text-box" ? textBoxBox(object)
          : null);
      if (!box) continue;
      context.globalAlpha = record.hiding ? .28 : 1;
      context.strokeStyle = record.kind === "image" ? state.paint.border || "#d8dbe2" : "rgba(38, 121, 184, 0.42)";
      context.strokeRect(box.x, box.y, box.w, box.h);
    }
    context.restore();
  }
  function widgetRefineOutlineTarget(widgetId) {
    const widget = visibleWidgets().find((item) => item.id === widgetId);
    return widget?.shell && !widget.pending && widget.renderActive !== false ? widget : null;
  }
  function strokeWidgetRefineOutline(context, widget, opacity = 1, muted = false, solid = false) {
    const box = widgetBox(widget),
      unit = 1 / state.scale;
    context.save();
    context.globalAlpha *= opacity;
    if (muted) context.strokeStyle = solid ? "#6b7280" : "rgba(107, 114, 128, 0.38)";
    else {
      context.strokeStyle = solid ? "#007aff" : "rgba(0, 122, 255, 0.34)";
    }
    context.lineWidth = (solid ? 2 : 1) * unit;
    context.setLineDash(solid ? [] : [4 * unit, 4 * unit]);
    context.lineCap = context.lineJoin = "round";
    context.strokeRect(box.x, box.y, box.w, box.h);
    context.restore();
  }
  function widgetRefineCandidateForId(widgetId) {
    const confirmation = state.widgetRefineConfirmation;
    if (confirmation?.widgetId === widgetId) return confirmation.candidate;
    return [state.widgetRefineCandidate, state.widgetRefineHoverCandidate].find(candidate => candidate?.widgetId === widgetId) || null;
  }
  function drawWidgetRefineButtonHoverOutline(context) {
    const widgetId = state.widgetRefineButtonHoverId;
    if (!["pen", "hand", "select"].includes(state.mode) || !widgetId || state.widgetRefineClickPulse?.widgetId === widgetId) return;
    const widget = widgetRefineOutlineTarget(widgetId);
    if (widget) strokeWidgetRefineOutline(context, widget, 1, widgetRefineCandidateForId(widgetId)?.instructionMode === "implicit-polish");
  }
  function triggerWidgetRefineClickPulse(widgetId) {
    if (!widgetId) return;
    state.widgetRefineClickPulse = { widgetId, startedAt:performance.now() };
    requestInteractionLayerRender();
  }
  function drawWidgetRefineClickPulse(context) {
    const pulse = state.widgetRefineClickPulse;
    if (!pulse) return;
    const elapsed = performance.now() - pulse.startedAt;
    if (elapsed >= WIDGET_REFINE_CLICK_PULSE_MS) {
      if (state.widgetRefineClickPulse === pulse) state.widgetRefineClickPulse = null;
      return;
    }
    if (!["pen", "hand", "select"].includes(state.mode)) return;
    const widget = widgetRefineOutlineTarget(pulse.widgetId);
    if (!widget) {
      if (state.widgetRefineClickPulse === pulse) state.widgetRefineClickPulse = null;
      return;
    }
    const progress = elapsed / WIDGET_REFINE_CLICK_PULSE_MS,
      opacity = Math.sin(progress * Math.PI * 2) ** 2;
    strokeWidgetRefineOutline(context, widget, opacity, widgetRefineCandidateForId(pulse.widgetId)?.instructionMode === "implicit-polish");
    requestInteractionLayerRender();
  }
  function currentWidgetRefineConfirmation() {
    const confirmation = state.widgetRefineConfirmation;
    if (!confirmation) return null;
    if (!validWidgetRefineCandidate(confirmation.candidate)) {
      state.widgetRefineConfirmation = null;
      return null;
    }
    const dirtyBox = confirmation.dirtyBox ? { ...confirmation.dirtyBox } : null,
      hasDirty = Boolean(confirmation.hasDirty && dirtyBox);
    return {
      ...confirmation,
      dirtyBox,
      hasDirty,
      instructionMode:hasDirty
        ? confirmation.candidate.instructionMode === "nearby-dirty" ? "nearby-dirty" : "viewport-dirty"
        : "implicit-polish",
    };
  }
  function widgetRefineEdgeMidpoints(box) {
    return [
      { x:box.x, y:box.y + box.h / 2, axis:"horizontal" },
      { x:box.x + box.w, y:box.y + box.h / 2, axis:"horizontal" },
      { x:box.x + box.w / 2, y:box.y, axis:"vertical" },
      { x:box.x + box.w / 2, y:box.y + box.h, axis:"vertical" },
    ];
  }
  function widgetRefineConnectorPoints(fromBox, toBox) {
    let closest = null;
    for (const from of widgetRefineEdgeMidpoints(fromBox))
      for (const to of widgetRefineEdgeMidpoints(toBox)) {
        const distance = Math.hypot(to.x - from.x, to.y - from.y);
        if (!closest || distance < closest.distance) closest = { from, to, distance };
      }
    if (!closest) return [];
    const { from, to } = closest;
    let points;
    if (from.axis === to.axis) {
      if (from.axis === "horizontal") {
        const middleX = (from.x + to.x) / 2;
        points = [from, { x:middleX, y:from.y }, { x:middleX, y:to.y }, to];
      } else {
        const middleY = (from.y + to.y) / 2;
        points = [from, { x:from.x, y:middleY }, { x:to.x, y:middleY }, to];
      }
    } else if (from.axis === "horizontal") points = [from, { x:to.x, y:from.y }, to];
    else points = [from, { x:from.x, y:to.y }, to];
    return points.filter((point, index) => !index || point.x !== points[index - 1].x || point.y !== points[index - 1].y);
  }
  function drawWidgetRefineConfirmation(context) {
    const confirmation = currentWidgetRefineConfirmation();
    if (!confirmation) return;
    const widget = widgetRefineOutlineTarget(confirmation.widgetId);
    if (!widget) return;
    strokeWidgetRefineOutline(context, widget, 1, !confirmation.hasDirty, true);
    if (!confirmation.dirtyBox) return;
    const box = confirmation.dirtyBox,
      widgetBounds = widgetBox(widget),
      unit = 1 / state.scale;
    context.save();
    context.strokeStyle = "#007aff";
    context.lineWidth = 2 * unit;
    context.setLineDash([]);
    context.lineCap = context.lineJoin = "round";
    context.strokeRect(box.x, box.y, box.w, box.h);
    context.strokeStyle = "#007aff";
    context.lineWidth = 2 * unit;
    context.setLineDash([]);
    const connector = widgetRefineConnectorPoints(box, widgetBounds);
    if (connector.length > 1) {
      context.beginPath();
      context.moveTo(connector[0].x, connector[0].y);
      for (const point of connector.slice(1)) context.lineTo(point.x, point.y);
      context.stroke();
    }
    context.restore();
  }
  function drawWidgetChrome(context) {
    if (!widgetRuntimeEnabled()) return;
    const widget = state.pendingWidget || (state.widgetEdit ? selectedWidget() : null);
    if (!widget) return;
    const box = widgetBox(widget),
      unit = 1 / state.scale,
      handle = 14 * unit;
    context.save();
    context.strokeStyle = state.paint.accent || "#4f46e5";
    context.globalAlpha = widget.pending ? .72 : 1;
    context.lineWidth = 2 * unit;
    if (widget.pending) {
      context.setLineDash([7 * unit, 6 * unit]);
      context.strokeRect(box.x, box.y, box.w, box.h);
      context.setLineDash([]);
    }
    context.beginPath();
    drawResizeHandle(context, box, handle);
    context.stroke();
    context.restore();
  }
  function positionImageSelectionMaterial() {
    const item = state.imageEdit ? selectedImage() : null;
    if (!item) {
      imageSelectionMaterial.hidden = true;
      return;
    }
    if (imageSelectionMaterial.hidden) imageSelectionMaterial.hidden = false;
    const box = imageBox(item),
      left = state.panX + box.x * state.scale,
      top = state.panY + box.y * state.scale,
      width = box.w * state.scale,
      height = box.h * state.scale,
      materialStyle = runtimeElementStyle(imageSelectionMaterial, "canvas-image-selection");
    materialStyle?.setProperty("--image-selection-x", `${left.toFixed(1)}px`);
    materialStyle?.setProperty("--image-selection-y", `${top.toFixed(1)}px`);
    materialStyle?.setProperty("--image-selection-width", `${width.toFixed(1)}px`);
    materialStyle?.setProperty("--image-selection-height", `${height.toFixed(1)}px`);
  }
  function drawImageChrome(context) {
    const item = state.imageEdit ? selectedImage() : null;
    if (!item) return;
    const box = imageBox(item),
      unit = 1 / state.scale,
      handle = 14 * unit;
    context.save();
    context.strokeStyle = "#2679b8";
    context.lineWidth = 2 * unit;
    context.beginPath();
    drawResizeHandle(context, box, handle);
    context.moveTo(box.x + box.w + handle * 0.08, box.y + box.h / 2 - handle * 0.48);
    context.lineTo(box.x + box.w + handle * 0.08, box.y + box.h / 2 + handle * 0.48);
    context.moveTo(box.x + box.w / 2 - handle * 0.48, box.y + box.h + handle * 0.08);
    context.lineTo(box.x + box.w / 2 + handle * 0.48, box.y + box.h + handle * 0.08);
    context.stroke();
    context.restore();
  }
  function pointDistanceToWidget(point, widget) {
    const box = widgetBox(widget),
      dx = point.x < box.x ? box.x - point.x : point.x > box.x + box.w ? point.x - box.x - box.w : 0,
      dy = point.y < box.y ? box.y - point.y : point.y > box.y + box.h ? point.y - box.y - box.h : 0;
    return Math.hypot(dx, dy);
  }
  function strokeWidgetProximity(widget, drawing) {
    if (!drawing || drawing.erase) return null;
    const points = [...drawing.trail];
    if (drawing.last && points.at(-1) !== drawing.last) points.push(drawing.last);
    if (!points.length) return null;
    let distance = Infinity,
      hits = 0;
    for (const point of points) {
      const next = pointDistanceToWidget(point, widget) * state.scale;
      distance = Math.min(distance, next);
      if (next <= WIDGET_REFINE_PROXIMITY_PX) hits++;
    }
    return distance <= WIDGET_REFINE_PROXIMITY_PX ? { distance, hits } : null;
  }
  function boxWidgetProximity(widget, box) {
    if (!box) return null;
    const target = widgetBox(widget),
      dx = box.x + box.w < target.x ? target.x - box.x - box.w : target.x + target.w < box.x ? box.x - target.x - target.w : 0,
      dy = box.y + box.h < target.y ? target.y - box.y - box.h : target.y + target.h < box.y ? box.y - target.y - target.h : 0,
      distance = Math.hypot(dx, dy) * state.scale;
    return distance <= WIDGET_REFINE_PROXIMITY_PX ? { distance, hits:intersection(box, target) ? 1 : 0 } : null;
  }
  function validWidgetRefineCandidate(candidate) {
    return Boolean(candidate && state.widgets.includes(candidate.widget) && !candidate.widget.hiddenForReplacement
      && !candidate.widget.pending && candidate.widget.shell && candidate.widget.renderActive !== false);
  }
  function widgetRefineHintHovered(candidate) {
    return Boolean(candidate && (state.widgetRefineHoveredWidgetId === candidate.widgetId || state.widgetRefineButtonHoverId === candidate.widgetId));
  }
  function scheduleWidgetRefineHintRender() {
    clearTimeout(state.widgetRefineHintTimer);
    state.widgetRefineHintTimer = 0;
    const now = Date.now(),
      candidates = [state.widgetRefineCandidate, state.widgetRefineHoverCandidate],
      next = candidates.reduce((deadline, candidate) => candidate && !widgetRefineHintHovered(candidate) && candidate.hintUntil > now
        ? Math.min(deadline, candidate.hintUntil)
        : deadline, Infinity);
    if (!Number.isFinite(next)) return;
    state.widgetRefineHintTimer = setTimeout(() => {
      state.widgetRefineHintTimer = 0;
      requestInteractionLayerRender();
    }, Math.max(0, next - now));
  }
  function hideWidgetRefineHint() {
    let changed = false;
    for (const candidate of [state.widgetRefineCandidate, state.widgetRefineHoverCandidate]) {
      if (!candidate || !candidate.hintUntil) continue;
      candidate.hintUntil = 0;
      changed = true;
    }
    if (changed) {
      scheduleWidgetRefineHintRender();
      requestInteractionLayerRender();
    }
  }
  function widgetRefineHintVisible(candidate) {
    return Boolean(candidate && (widgetRefineHintHovered(candidate) || candidate.hintUntil > Date.now()));
  }
  function clearWidgetRefineHoverCandidate() {
    clearTimeout(state.widgetRefineHoverTimer);
    state.widgetRefineHoverTimer = 0;
    state.widgetRefineHoverCandidate = null;
    scheduleWidgetRefineHintRender();
  }
  function clearWidgetRefineCandidate() {
    clearWidgetRefineHoverCandidate();
    clearTimeout(state.widgetRefineHintTimer);
    state.widgetRefineHintTimer = 0;
    const markedId = state.widgetRefineCandidate?.widgetId,
      panelId = state.widgetRefineConfirmation?.widgetId;
    state.widgetRefineCandidate = null;
    state.widgetRefineConfirmation = null;
    if (panelId) releaseWidgetHeaderToken(panelId, WIDGET_REFINE_PANEL_TOKEN);
    if (markedId) releaseWidgetHeaderToken(markedId, WIDGET_HEADER_MARKS_TOKEN);
    requestInteractionLayerRender();
  }
  function dismissWidgetRefineCandidate() {
    clearWidgetRefineCandidate();
  }
