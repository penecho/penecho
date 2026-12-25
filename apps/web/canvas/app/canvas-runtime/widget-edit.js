// Moving, sizing and deleting a Widget.
  function beginWidgetEdit(widget) {
    if (!widget || widget.pending) return false;
    if (state.imageEdit) acceptImageEdit({ restoreMode:false });
    if (state.widgetEdit?.id === widget.id) {
      // A source commit can seal history while keeping this Widget selected.
      recordWidgetsBefore();
      return true;
    }
    if (state.widgetEdit) acceptWidgetEdit();
    recordWidgetsBefore();
    state.selectedWidgetId = widget.id;
    state.widgetEdit = {
      id:widget.id,
      before:widgetLayout(widget),
      beforeIndex:state.widgets.indexOf(widget),
      beforeFrontCanvasObjectKind:state.frontCanvasObjectKind,
      beforeFrontPlacedCanvasObjectKind:state.frontPlacedCanvasObjectKind,
      changed:false,
    };
    syncWidgetHostStates();
    requestInteractionLayerRender();
    return true;
  }
  function acceptWidgetEdit(options = null) {
    options ||= {};
    const edit = state.widgetEdit;
    if (edit) clearHandToolbarTarget("widget", edit.id);
    state.widgetGesture?.widget.shell?.classList.remove("is-resizing");
    state.widgetGesture = null;
    state.widgetEdit = null;
    state.selectedWidgetId = null;
    if (edit?.changed) {
      state.userRevision++;
      saveUserCanvasChange();
    } else if (edit) state.widgetHistoryBefore = null;
    syncWidgetHostStates();
    requestInteractionLayerRender();
    if (edit) setStatusKey("ready");
    if (edit && options.showHint) showHandStatusHint("widget-confirmed", ["handWidgetConfirmedHint", "handAutoAIManual"]);
    return Boolean(edit);
  }
  function cancelWidgetEdit() {
    const edit = state.widgetEdit,
      widget = edit ? state.widgets.find((item) => item.id === edit.id) : null;
    if (edit) clearHandToolbarTarget("widget", edit.id);
    if (widget) {
      Object.assign(widget, edit.before);
      setWidgetStackIndex(widget, edit.beforeIndex);
      restoreCanvasObjectFrontKinds(edit.beforeFrontCanvasObjectKind, edit.beforeFrontPlacedCanvasObjectKind);
      positionWidget(widget);
    }
    state.widgetHistoryBefore = null;
    state.widgetGesture?.widget.shell?.classList.remove("is-resizing");
    state.widgetGesture = null;
    state.widgetEdit = null;
    state.selectedWidgetId = null;
    syncWidgetHostStates();
    requestInteractionLayerRender();
    if (edit) setStatusKey("ready");
    return Boolean(edit);
  }
  function widgetResizeHit(box, point, pointerType = "mouse") {
    const scale = Math.max(.03, Number(state.scale) || 1),
      edge = (pointerType === "touch" ? 44 : 14) / scale,
      corner = (pointerType === "touch" ? 56 : 32) / scale,
      right = box.x + box.w,
      bottom = box.y + box.h,
      nearCorner = point.x >= right - corner && point.x <= right + edge
        && point.y >= bottom - corner && point.y <= bottom + edge,
      nearRight = Math.abs(point.x - right) <= edge
        && point.y >= box.y - edge && point.y <= bottom + edge,
      nearBottom = Math.abs(point.y - bottom) <= edge
        && point.x >= box.x - edge && point.x <= right + edge;
    if (nearCorner) return "resize";
    if (nearRight) return "width";
    if (nearBottom) return "height";
    return null;
  }
  function widgetControlHit(widget, point, pointerType = "mouse") {
    const box = widgetBox(widget),
      handle = 14 / state.scale,
      actionRadius = pointerType === "touch" ? 22 / state.scale : Math.max(handle * 0.8, 9 / state.scale),
      controls = [
        ...Object.entries(draftActionPoints(box, handle, false, true)).map(([hit, target]) => ({ hit, target, radius:actionRadius })),
      ],
      control = controls
        .map((item) => ({ ...item, distance:Math.hypot(point.x - item.target.x, point.y - item.target.y) }))
        .filter((item) => item.distance <= item.radius)
        .sort((a, b) => a.distance - b.distance)[0];
    const resizeHit = widgetResizeHit(box, point, pointerType);
    if (resizeHit) return resizeHit;
    if (control) return control.hit;
    return point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h ? "move" : null;
  }
  function widgetPointerHit(point, pointerType = "mouse", includeUnselected = false) {
    if (!widgetRuntimeEnabled()) return null;
    if (state.pendingWidget) {
      const hit = widgetControlHit(state.pendingWidget, point, pointerType);
      if (hit && hit !== "move") return { widget:state.pendingWidget, hit, pending:true };
      if (includeUnselected && hit === "move") return { widget:state.pendingWidget, hit, pending:true };
    }
    const selected = selectedWidget();
    if (selected && state.widgetEdit) {
      const hit = widgetControlHit(selected, point, pointerType);
      if (hit && hit !== "move") return { widget:selected, hit, pending:false };
      if (includeUnselected && hit === "move") return { widget:selected, hit, pending:false };
    }
    if (includeUnselected) {
      const widgets = visibleWidgets();
      for (let index = widgets.length - 1; index >= 0; index--) {
        const widget = widgets[index],
          box = widgetBox(widget);
        if (point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return { widget, hit:"move", pending:false };
      }
    }
    return null;
  }
  function widgetResizeCursor(point, pointerType = "mouse") {
    const hit = widgetPointerHit(point, pointerType, false)?.hit;
    if (hit === "resize") return "nwse-resize";
    if (hit === "width") return "ew-resize";
    if (hit === "height") return "ns-resize";
    return "";
  }
  function syncWidgetResizeCursor(point, pointerType = "mouse") {
    if (!["hand", "select"].includes(state.mode) || state.viewMode || state.spacePan || pointerType === "touch" || state.widgetGesture || state.imageGesture) return false;
    const cursor = widgetResizeCursor(point, pointerType) || imageResizeCursor(point, pointerType);
    if (cursor) setCanvasCursor(cursor);
    else resetCanvasCursor();
    return Boolean(cursor);
  }
  let widgetFitRequestSequence = 0;
  function widgetContentFitUnchanged(widget, start, html) {
    return widget.html === html && ["x", "y", "w", "h", "contentW", "contentH", "fitContent", "fitContentAxes"].every(key =>
      key === "fitContent" ? (widget[key] === true) === (start[key] === true)
        : key === "fitContentAxes" ? (widget[key] || null) === (start[key] || null) : widget[key] === start[key]);
  }
  function requestWidgetAutomaticContentFit(widget) {
    const automatic = widget.autoContentHeight;
    if (!automatic || !automatic.documentReady || !widget.mcpDocumentLoaded || !widget.hostReady || !widget.frame?.contentWindow) return false;
    widget.autoContentHeight = null;
    // Scene stages fill a viewport; measuring them as flowing HTML collapses
    // their percentage-height basis and can persist an empty fitted layout.
    if (widget.sourceFormat === "penecho-scene+json") return false;
    if (widget.maximized || widget.contentFitRequest || !widgetContentFitUnchanged(widget, automatic.start, automatic.html)) return false;
    const requestId = `widget-fit-${++widgetFitRequestSequence}`;
    widget.contentFitRequest = { ...automatic, requestId, hit:"height", automatic:true };
    widget.frame.contentWindow.postMessage({ type:"penecho-widget-fit-request", requestId, hit:"height", automatic:true }, widget.hostOrigin || location.origin);
    return true;
  }
  function applyWidgetAutomaticContentFit(widget, request, height) {
    const start = request.start, index = state.history.indexOf(request.historyEntry),
      contentH = Math.max(1, Math.ceil(height)), h = contentH * start.h / start.contentH;
    if (index < 0 || state.future.length || !state.widgets.includes(widget) || widget.maximized
      || state.widgetGesture?.widget === widget || state.widgetEdit?.id === widget.id && state.widgetEdit.changed
      || contentH >= (request.defaultContentHeight || start.contentH) * 2 || contentH > MAX_WIDGET_CONTENT_DIMENSION || start.y + h > SIZE) return false;
    // This settles the original create action. Update only unchanged snapshots
    // of this Widget so later Undo/Redo preserves its measured height, including
    // when other objects were added while its assets were loading.
    const snapshots = state.history.slice(index).flatMap(entry => [entry.widgetsBefore, entry.widgetsAfter]);
    snapshots.push(state.widgetHistoryBefore);
    const records = snapshots.flatMap(items => Array.isArray(items) ? items.filter(item => item.id === widget.id) : []);
    if (!records.length || records.some(item => !widgetContentFitUnchanged(item, start, request.html))) return false;
    const fitted = { h, contentH, fitContentAxes:"height" };
    Object.assign(widget, fitted);
    for (const item of records) Object.assign(item, fitted);
    if (state.widgetEdit?.id === widget.id) Object.assign(state.widgetEdit.before, fitted);
    widget.contentVersion++;
    widget.snapshotDataUrl = "";
    state.userRevision++;
    window.PenEchoStudioNavigator?.updateDocument?.();
    canvasAgentSyncState();
    return true;
  }
  function requestWidgetContentFit(widget, hit) {
    if (!widget || !["width", "height", "resize"].includes(hit) || state.viewMode || state.spacePan || !["hand", "select"].includes(state.mode)
      || widget.maximized || !widget.hostReady || !widget.frame?.contentWindow) return false;
    if (!widget.pending) beginWidgetEdit(widget);
    const requestId = `widget-fit-${++widgetFitRequestSequence}`;
    widget.contentFitRequest = { requestId, hit, start:widgetLayout(widget), html:widget.html };
    widget.frame.contentWindow.postMessage({ type:"penecho-widget-fit-request", requestId, hit }, widget.hostOrigin || location.origin);
    return true;
  }
  function applyWidgetContentFit(widget, message) {
    const request = widget.contentFitRequest;
    if (!request || message.requestId !== request.requestId) return false;
    widget.contentFitRequest = null;
    const start = request.start;
    if (!widgetContentFitUnchanged(widget, start, request.html)
      || !Number.isFinite(message.width) || !Number.isFinite(message.height) || message.width <= 0 || message.height <= 0) {
      sendWidgetHostState(widget, undefined, undefined, true);
      return false;
    }
    if (request.automatic) {
      const applied = applyWidgetAutomaticContentFit(widget, request, message.height);
      if (applied) {
        positionWidget(widget);
        refreshHandObjectToolbar();
        requestInteractionLayerRender();
        requestRender();
      }
      sendWidgetHostState(widget, undefined, undefined, true);
      return applied;
    }
    const width = request.hit !== "height", height = request.hit !== "width";
    const scaleX = start.w / start.contentW, scaleY = start.h / start.contentH;
    if (width) {
      widget.contentW = Math.max(start.contentW, Math.min(message.width, (SIZE - start.x) / scaleX));
      widget.w = widget.contentW * scaleX;
    }
    if (height) {
      widget.contentH = Math.max(start.contentH, Math.min(message.height, (SIZE - start.y) / scaleY));
      widget.h = widget.contentH * scaleY;
    }
    const previous = widget.fitContent ? "resize" : widget.fitContentAxes;
    widget.fitContentAxes = previous && previous !== request.hit ? "resize" : request.hit;
    if (!widget.pending && state.widgetEdit?.id === widget.id) state.widgetEdit.changed = true;
    positionWidget(widget);
    sendWidgetHostState(widget, undefined, undefined, true);
    refreshHandObjectToolbar();
    requestInteractionLayerRender();
    return true;
  }
  // `reflow` makes a corner drag change the Widget's page size at the same zoom, so its
  // content lays out again (diagrams); otherwise a corner drag scales the whole Widget.
  function resizeWidgetBox(start, point, hit, minimumWidth = 300, minimumHeight = 200, limit = SIZE, reflow = false) {
    const contentW = start.contentW ?? start.w,
      contentH = start.contentH ?? start.h;
    if (reflow && ["resize", "resize-nw", "resize-ne", "resize-sw"].includes(hit)) {
      const scaleX = start.w / contentW, scaleY = start.h / contentH,
        west = hit.endsWith("w"), north = hit.includes("-n"), right = start.x + start.w, bottom = start.y + start.h,
        w = Math.max(Math.max(1, minimumWidth * scaleX), Math.min(west ? right : limit - start.x, west ? right - point.x : point.x - start.x)),
        h = Math.max(Math.max(1, minimumHeight * scaleY), Math.min(north ? bottom : limit - start.y, north ? bottom - point.y : point.y - start.y));
      return { ...start, x:west ? right - w : start.x, y:north ? bottom - h : start.y, w, h, contentW:w / scaleX, contentH:h / scaleY };
    }
    if (hit === "width") {
      const displayScale = start.h / contentH,
        minimum = Math.max(1, minimumWidth * displayScale),
        maximum = limit - start.x,
        width = Math.max(minimum, Math.min(maximum, point.x - start.x));
      return { ...start, w:width, contentW:width / displayScale };
    }
    if (hit === "height") {
      const displayScale = start.w / contentW,
        minimum = Math.max(1, minimumHeight * displayScale),
        maximum = limit - start.y,
        height = Math.max(minimum, Math.min(maximum, point.y - start.y));
      return { ...start, h:height, contentH:height / displayScale };
    }
    if (["resize-nw", "resize-ne", "resize-sw"].includes(hit)) {
      const west = hit.endsWith("w"), north = hit.includes("-n"), right = start.x + start.w, bottom = start.y + start.h,
        requested = Math.max((west ? right - point.x : point.x - start.x) / start.w, (north ? bottom - point.y : point.y - start.y) / start.h),
        maximum = Math.min((west ? right : limit - start.x) / start.w, (north ? bottom : limit - start.y) / start.h),
        minimum = Math.max(minimumWidth / start.w, minimumHeight / start.h),
        scale = Math.min(maximum, Math.max(minimum, requested)), w = start.w * scale, h = start.h * scale;
      return { ...start, x:west ? right - w : start.x, y:north ? bottom - h : start.y, w, h };
    }
    const minimumScale = Math.max(minimumWidth / contentW, minimumHeight / contentH),
      maximumScale = Math.min((limit - start.x) / start.w, (limit - start.y) / start.h),
      requestedScale = Math.max((point.x - start.x) / start.w, (point.y - start.y) / start.h),
      scale = Math.max(minimumScale, Math.min(maximumScale, requestedScale));
    return { ...start, w:start.w * scale, h:start.h * scale };
  }
  function beginWidgetGesture(event, point, result) {
    if (!result?.widget) return false;
    if (result.hit === "accept") return (result.pending ? acceptPendingWidget({ showHint:true }) : acceptWidgetEdit({ showHint:true })) || true;
    if (result.hit === "cancel") return (result.pending ? rejectPendingWidget() : deleteWidget(result.widget)) || true;
    if (!result.pending) {
      beginWidgetEdit(result.widget);
      // Starting a selection must not reorder overlapping widgets.
    }
    // Note cards keep their portrait shape: edge handles scale the whole card.
    const hit = typeof noteCardWidget === "function" && noteCardWidget(result.widget) && ["width", "height"].includes(result.hit) ? "resize" : result.hit;
    state.widgetGesture = {
      id:event.pointerId,
      pointerType:event.pointerType,
      widget:result.widget,
      pending:result.pending,
      hit,
      startPoint:point,
      start:widgetLayout(result.widget),
      changed:false,
    };
    setCanvasCursor(["resize", "resize-nw"].includes(result.hit) ? "nwse-resize" : ["resize-ne", "resize-sw"].includes(result.hit) ? "nesw-resize" : result.hit === "width" ? "ew-resize" : result.hit === "height" ? "ns-resize" : "grabbing");
    requestInteractionLayerRender();
    return true;
  }
  function updateWidgetGesturePoint(gesture, point) {
    const widget = gesture.widget;
    if (gesture.hit === "move") {
      widget.x = Math.max(0, Math.min(SIZE - widget.w, gesture.start.x + point.x - gesture.startPoint.x));
      widget.y = Math.max(0, Math.min(SIZE - widget.h, gesture.start.y + point.y - gesture.startPoint.y));
    } else Object.assign(widget, resizeWidgetBox(gesture.start, point, gesture.hit, 300, 200, SIZE, isResponsiveDiagramWidget(widget)));
    gesture.changed = ["x", "y", "w", "h"].some((key) => Math.abs(widget[key] - gesture.start[key]) > 0.01);
    positionWidget(widget);
    requestInteractionLayerRender();
    return true;
  }
  function updateWidgetGesture(event) {
    const gesture = state.widgetGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    return updateWidgetGesturePoint(gesture, clientPoint(event));
  }
  function finishReleasedWidgetGesture(event) {
    const gesture = state.widgetGesture;
    if (!gesture || event.pointerType !== "mouse" || Number(event.buttons) !== 0) return false;
    if (gesture.pointerType && gesture.pointerType !== event.pointerType) return false;
    if (gesture.source !== "widget-host" && gesture.id !== event.pointerId) return false;
    return finishWidgetGesture({ pointerId:gesture.id });
  }
  function finishInterruptedWidgetGesture(event) {
    const gesture = state.widgetGesture;
    if (!gesture) return false;
    if (event.type === "visibilitychange" && !document.hidden) return false;
    if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
      if (gesture.source === "widget-host") {
        if (gesture.pointerType !== "mouse" || event.pointerType !== "mouse" || Number(event.buttons) !== 0) return false;
      } else if (gesture.id !== event.pointerId) return false;
    }
    finishHandToolbarOperation(gesture.id);
    return finishWidgetGesture({ pointerId:gesture.id });
  }
  function finishStaleWidgetHostGesture(event) {
    const gesture = state.widgetGesture;
    if (!gesture || gesture.source !== "widget-host" || event.pointerType !== "mouse" || Number(event.button) !== 0) return false;
    return finishWidgetGesture({ pointerId:gesture.id });
  }
  function validWidgetHostDrag(message) {
    return message && ["penecho-widget-drag-start", "penecho-widget-drag-move", "penecho-widget-drag-end"].includes(message.type)
      && Number.isInteger(message.pointerId) && Math.abs(message.pointerId) <= 0x7fffffff
      && ["mouse", "pen", "touch"].includes(message.pointerType)
      && ["width", "height", "resize"].includes(message.hit)
      && [message.localX, message.localY, message.screenX, message.screenY].every(value => Number.isFinite(value) && Math.abs(value) <= 10000000);
  }
  function validWidgetHostTouch(message) {
    return message && ["penecho-widget-touch-start", "penecho-widget-touch-move", "penecho-widget-touch-end"].includes(message.type)
      && Number.isInteger(message.pointerId) && Math.abs(message.pointerId) <= 0x7fffffff
      && message.pointerType === "touch"
      && [message.localX, message.localY, message.screenX, message.screenY].every(value => Number.isFinite(value) && Math.abs(value) <= 10000000);
  }
  function validWidgetHostActivate(message) {
    return message?.type === "penecho-widget-activate"
      && Number.isInteger(message.pointerId) && Math.abs(message.pointerId) <= 0x7fffffff
      && ["mouse", "pen", "touch"].includes(message.pointerType)
      && [message.localX, message.localY, message.screenX, message.screenY].every(value => Number.isFinite(value) && Math.abs(value) <= 10000000);
  }
  function validWidgetRuntimeDiagnostics(message) {
    return message && message.type === "penecho-widget-runtime-diagnostics"
      && typeof message.truncated === "boolean" && Array.isArray(message.errors) && message.errors.length <= 5
      && message.errors.every(error => error && typeof error === "object"
        && ["error", "unhandledrejection", "script-load"].includes(error.kind)
        && typeof error.name === "string" && error.name.length > 0 && error.name.length <= 80
        && typeof error.message === "string" && error.message.length > 0 && error.message.length <= 400
        && typeof error.file === "string" && error.file.length > 0 && error.file.length <= 300
        && Number.isInteger(error.line) && error.line >= 0 && error.line <= 10000000
        && Number.isInteger(error.column) && error.column >= 0 && error.column <= 10000000
        && Number.isInteger(error.repeatedCount) && error.repeatedCount >= 1 && error.repeatedCount <= 1000000
        && Array.isArray(error.stack) && error.stack.length <= 3
        && error.stack.every(frame => typeof frame === "string" && frame.length > 0 && frame.length <= 300));
  }
  function validVisualExplainerDiagnostics(message) {
    const diagnostics=message?.diagnostics;
    return message?.type === "penecho-visual-explainer-diagnostics" && diagnostics && typeof diagnostics === "object"
      && diagnostics.version === 1 && ["pass","warn","fail"].includes(diagnostics.status)
      && Number.isInteger(diagnostics.score) && diagnostics.score >= 0 && diagnostics.score <= 100
      && ["comfortable","compact","dense"].includes(diagnostics.density)
      && Number.isInteger(diagnostics.deterministicAttempts) && diagnostics.deterministicAttempts >= 1 && diagnostics.deterministicAttempts <= 3
      && typeof diagnostics.issueSignature === "string" && diagnostics.issueSignature.length <= 1200
      && typeof diagnostics.semanticReplanRecommended === "boolean"
      && Array.isArray(diagnostics.issues) && diagnostics.issues.length <= 12
      && diagnostics.issues.every(issue=>issue&&typeof issue === "object"&&typeof issue.code === "string"&&/^[A-Z][A-Z0-9_]{1,63}$/.test(issue.code)
        && ["warning","error"].includes(issue.severity)&&typeof issue.message === "string"&&issue.message.length>0&&issue.message.length<=300
        && (issue.sectionId===undefined||typeof issue.sectionId === "string"&&issue.sectionId.length>0&&issue.sectionId.length<=64));
  }
  function widgetHostPointerId(widget, pointerId) {
    return `widget-host:${widget.id}:${pointerId}`;
  }
  function widgetHostViewportPoint(widget, message) {
    const rect = widget.frame?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return {
      x:rect.left + message.localX * rect.width / widget.contentW,
      y:rect.top + message.localY * rect.height / widget.contentH,
    };
  }
  function handObjectToolbarTargetFromWidgetMessage(widget, message) {
    const viewportPoint = widgetHostViewportPoint(widget, message);
    if (!viewportPoint) return { kind:"widget", object:widget };
    return handObjectToolbarTargetAtPoint(clientPoint({ clientX:viewportPoint.x, clientY:viewportPoint.y })) || { kind:"widget", object:widget };
  }
  function widgetHostTrackedPoint(anchor, message) {
    if (!anchor) return null;
    return {
      x:anchor.clientX + (message.screenX - anchor.screenX) * screenClientRatio,
      y:anchor.clientY + (message.screenY - anchor.screenY) * screenClientRatio,
    };
  }
  function calibrateScreenClientRatio(event, moved) {
    const current = { screenX:event.screenX, screenY:event.screenY, clientX:event.clientX, clientY:event.clientY };
    if (![current.screenX, current.screenY, current.clientX, current.clientY].every(Number.isFinite)) return;
    const previous = screenCalibration.get(event.pointerId);
    screenCalibration.set(event.pointerId, current);
    if (!moved || !previous) return;
    const dsX = current.screenX - previous.screenX, dsY = current.screenY - previous.screenY,
      dcX = current.clientX - previous.clientX, dcY = current.clientY - previous.clientY,
      ds2 = dsX * dsX + dsY * dsY;
    if (ds2 < 16) return;
    const candidate = (dcX * dsX + dcY * dsY) / ds2;
    if (!Number.isFinite(candidate) || candidate <= 0.25 || candidate >= 4) return;
    screenClientRatio = Math.min(4, Math.max(0.25, screenClientRatio * 0.7 + candidate * 0.3));
  }
  function beginWidgetHostTouch(widget, message) {
    if (state.mode !== "select" || !validWidgetHostTouch(message) || message.type !== "penecho-widget-touch-start") return false;
    const point = widgetHostViewportPoint(widget, message);
    if (!point) return false;
    const id = widgetHostPointerId(widget, message.pointerId);
    widgetHostPointerAnchors.set(id, { clientX:point.x, clientY:point.y, screenX:message.screenX, screenY:message.screenY });
    beginWidgetOwnedHandGesture(id);
    const token = `pointer:${id}`,
      target = handObjectToolbarTargetFromWidgetMessage(widget, message),
      key = focusHandObject(target.kind, target.object, token);
    if (key) state.handPointerFocusKeys.set(id, { key, token });
    return true;
  }
  function updateWidgetHostTouch(widget, message) {
    if (state.mode !== "select" || !validWidgetHostTouch(message) || message.type !== "penecho-widget-touch-move") return false;
    const id = widgetHostPointerId(widget, message.pointerId),
      point = widgetHostTrackedPoint(widgetHostPointerAnchors.get(id), message) || widgetHostViewportPoint(widget, message);
    if (!point || !state.handWidgetPointerIds.has(id)) return false;
    return updateHandObjectFocus({ pointerId:id });
  }
  function finishWidgetHostTouch(widget, message) {
    if (!validWidgetHostTouch(message) || message.type !== "penecho-widget-touch-end") return false;
    const id = widgetHostPointerId(widget, message.pointerId);
    if (!state.handWidgetPointerIds.has(id)) return false;
    finishHandObjectFocus({ pointerId:id });
    finishWidgetOwnedHandGesture(id);
    widgetHostPointerAnchors.delete(id);
    finishWidgetRefineTouch(id);
    return true;
  }
  function beginWidgetHostDrag(widget, message) {
    if (!validWidgetHostDrag(message) || message.type !== "penecho-widget-drag-start") return false;
    if (message.pointerType === "touch") {
      const id = widgetHostPointerId(widget, message.pointerId);
      if ([...state.handWidgetPointerIds].some((pointerId) => pointerId !== id)) return false;
    }
    if (state.widgetGesture || state.pendingGesture || state.animationGesture || state.selectionGesture || state.drawing || state.panGesture || state.touchGesture) return false;
    const pending = widget === state.pendingWidget && widget.pending === true;
    if (!pending && (!state.widgets.includes(widget) || !beginWidgetEdit(widget))) return false;
    const viewportPoint = widgetHostViewportPoint(widget, message);
    if (!viewportPoint) return false;
    if (!pending) bringHtmlWidgetToFront(widget);
    state.widgetGesture = {
      id:widgetHostPointerId(widget, message.pointerId),
      hostPointerId:message.pointerId,
      pointerType:message.pointerType,
      source:"widget-host",
      widget,
      pending,
      hit:message.hit,
      startPoint:clientPoint({ clientX:viewportPoint.x, clientY:viewportPoint.y }),
      hostAnchor:{ clientX:viewportPoint.x, clientY:viewportPoint.y, screenX:message.screenX, screenY:message.screenY },
      start:widgetLayout(widget),
      changed:false,
    };
    setCanvasCursor(message.hit === "resize" ? "nwse-resize" : message.hit === "width" ? "ew-resize" : message.hit === "height" ? "ns-resize" : "grabbing");
    requestInteractionLayerRender();
    return true;
  }
  function updateWidgetHostDrag(widget, message) {
    const gesture = state.widgetGesture;
    if (!validWidgetHostDrag(message) || !gesture || gesture.source !== "widget-host" || gesture.widget !== widget || gesture.hostPointerId !== message.pointerId) return false;
    const viewportPoint = widgetHostTrackedPoint(gesture.hostAnchor, message) || widgetHostViewportPoint(widget, message);
    if (!viewportPoint) return false;
    return updateWidgetGesturePoint(gesture, clientPoint({ clientX:viewportPoint.x, clientY:viewportPoint.y }));
  }
  function finishWidgetHostDrag(widget, message) {
    const gesture = state.widgetGesture;
    if (!validWidgetHostDrag(message) || message.type !== "penecho-widget-drag-end" || !gesture || gesture.source !== "widget-host" || gesture.widget !== widget || gesture.hostPointerId !== message.pointerId) return false;
    updateWidgetHostDrag(widget, message);
    return finishWidgetGesture({ pointerId:gesture.id });
  }
  function finishWidgetGesture(event) {
    const gesture = state.widgetGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    gesture.widget.shell?.classList.remove("is-resizing");
    state.widgetGesture = null;
    resetCanvasCursor();
    if (!gesture.pending && state.widgetEdit?.id === gesture.widget.id) {
      // A concurrent source commit may rebase the geometry Undo boundary.
      state.widgetEdit.changed ||= JSON.stringify(widgetLayout(gesture.widget)) !== JSON.stringify(state.widgetEdit.before);
    }
    positionWidget(gesture.widget);
    if (!gesture.pending) refreshHandObjectToolbar();
    requestInteractionLayerRender();
    return true;
  }
  function deleteWidget(widget) {
    if (!widget || widget.pending || !state.widgets.includes(widget)) return false;
    clearHandToolbarTarget("widget", widget.id, { preserveInactive:false });
    recordWidgetsBefore();
    unmountWidget(widget);
    state.widgets = state.widgets.filter((item) => item !== widget);
    if (state.selectedWidgetId === widget.id) {
      state.selectedWidgetId = null;
      state.widgetEdit = null;
      state.widgetGesture = null;
    }
    state.userRevision++;
    saveUserCanvasChange();
    requestInteractionLayerRender();
    setStatusKey("widgetDeleted");
    return true;
  }
