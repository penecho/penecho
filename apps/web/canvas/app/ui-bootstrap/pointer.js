// From pointer to stroke, move or choice.
  function beginCanvasPointerAction(e, point) {
    const options = arguments[2] || {};
    const forceEraser = options.forceEraser === true;
    if (state.selectedAnimationId) acceptAnimationEdit();
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (!forceEraser && typeof assistShapePointerDown === "function" && assistShapePointerDown(e, point)) return;
    if (!forceEraser && state.mode === "hand") {
      state.panGesture = {
        id: e.pointerId,
        last: { x: e.clientX, y: e.clientY },
      };
      setCanvasCursor("grabbing");
      setNavigating(true);
      return;
    }
    if (!forceEraser && state.mode === "text" && e.pointerType === "touch") {
      if (!valid(point)) {
        setStatusKey("outsideCanvas");
        return;
      }
      state.textTap = { id: e.pointerId, startX: e.clientX, startY: e.clientY, point };
      return;
    }
    if (!forceEraser && state.mode === "fill") {
      if (!valid(point)) {
        setStatusKey("outsideCanvas");
        return;
      }
      // A finger may still pan: touch fills on release, if it did not move.
      if (e.pointerType === "touch") state.fillTap = { id: e.pointerId, startX: e.clientX, startY: e.clientY, point };
      else fillInkAt(point);
      return;
    }
    if (!forceEraser && state.mode === "text") {
      if (!valid(point)) {
        setStatusKey("outsideCanvas");
        return;
      }
      createTextEditor(point);
      return;
    }
    if (!forceEraser && state.mode === "area-eraser") {
      if (!valid(point)) {
        setStatusKey("outsideCanvas");
        return;
      }
      beginAreaEraseGesture(e, point);
      return;
    }
    if (!forceEraser && state.mode === "select" && e.pointerType !== "touch") {
      if (state.pending) {
        setStatusKey("pendingConfirm");
        return;
      }
      if (!valid(point)) {
        setStatusKey("outsideCanvas");
        return;
      }
      deselectAnimation();
      handleSelectionPointerDown(e, point);
      return;
    }
    if (e.pointerType === "touch" && !options.touchInk) {
      // A phone in either orientation uses Pen for ink. Wait for a drag or a
      // completed tap so the first contact of a pinch never stamps a dot.
      if (state.mode === "pen" && !window.PenEchoIPadCanvas && Math.min(window.screen.width, window.screen.height) <= 700) {
        if (state.drawing) return;
        state.touchPenStart = { event:e, point, inputTransform:options.inputTransform };
        return;
      }
      state.panGesture = {
        id: e.pointerId,
        last: { x: e.clientX, y: e.clientY },
      };
      setNavigating(true);
      return;
    }
    const p = point;
    if (!valid(p)) {
      setStatusKey("outsideCanvas");
      return;
    }
    supersedeActiveAI("user-input-started");
    clearTimeout(state.timer);
    state.timer = 0;
    hideWidgetRefineHint();
    if (state.imageEdit || state.selectedImageId) acceptImageEdit({ restoreMode:false });
    releaseWidgetsForDrawing();
    const erasing = forceEraser || state.mode === "eraser";
    if (erasing) clearWidgetRefineCandidate();
    else state.latestTypedInput = null;
    const cssSize = erasing ? state.eraser : pressureWidth(e),
      size = logicalWidth(cssSize);
    state.userRevision++;
    state.drawing = {
      id: e.pointerId,
      pointerType: e.pointerType,
      last: p,
      size,
      color: state.inkColor,
      inputTransform: options.inputTransform || captureDrawingTransform(),
      samples: [],
      committedSamples: 0,
      start: p,
      points: 1,
      screenDistance: 0,
      widthMin: cssSize,
      widthMax: cssSize,
      bbox: { x: p.x, y: p.y, w: 0, h: 0 },
      trail: [p],
      erase: erasing,
      dirtyMaskTouched:erasing ? new Set() : null,
    };
    if (typeof smartSuggestDrawingStarted === "function") smartSuggestDrawingStarted(state.drawing);
    if (!erasing) noteInkForLassoNudge();
    view.classList.add("is-drawing");
    updateCanvasPointerPreview(e, p);
    appendLiveInkSample(state.drawing, p, size);
  }
  function startPendingTouchInk(event) {
    const start = state.touchPenStart;
    if (start?.event.pointerId !== event.pointerId) return;
    if (event.type === "pointermove" && Math.hypot(event.clientX - start.event.clientX, event.clientY - start.event.clientY) <= 6) return;
    state.touchPenStart = null;
    if (event.type === "pointercancel" || state.handToolbarTap?.id === event.pointerId) return;
    beginCanvasPointerAction(start.event, start.point, { inputTransform:start.inputTransform, touchInk:true });
  }
  function beginHandObjectResize(event, point) {
    if (!["hand", "select"].includes(state.mode) || state.viewMode || state.spacePan || event.pointerType === "touch" || Number(event.button) !== 0 || !point || !valid(point)) return false;
    if (state.mode === "select" && state.pending) {
      const result = pendingHit(state.pending, event, state.pending.revealProgress < 1),
        hit = typeof result === "string" ? result : result?.hit,
        itemIndex = result && typeof result === "object" ? result.itemIndex : null;
      if (["resize", "width", "height", "batch-resize"].includes(hit)) {
        beginPendingGesture(event, hit, itemIndex);
        return true;
      }
    }
    const widgetResult = widgetRuntimeEnabled() ? widgetPointerHit(point, event.pointerType, false) : null;
    if (widgetResult && ["resize", "width", "height"].includes(widgetResult.hit)) {
      refreshHandObjectToolbar();
      return beginWidgetGesture(event, point, widgetResult);
    }
    const imageResult = imagePointerHit(point, event.pointerType, false);
    if (imageResult && ["resize", "width", "height"].includes(imageResult.hit)) {
      if (state.selectedAnimationId) acceptAnimationEdit();
      refreshHandObjectToolbar();
      return beginImageGesture(event, point, imageResult);
    }
    const animationResult = state.mode === "select" ? animationPointerHit(point, event.pointerType) : null;
    if (animationResult && ["resize", "width", "height"].includes(animationResult.hit)) {
      refreshHandObjectToolbar();
      return beginAnimationGesture(event, point, animationResult);
    }
    return false;
  }
  function handleCanvasPointerDown(e) {
    if (e.pointerType !== "touch" || state.mode !== "pen" && !canvasLassoToolActive() || state.viewMode || state.spacePan || e.altKey) state.widgetTouchLastTap = null;
    const inputWidgetId = e.target?.closest?.(".canvas-widget")?.dataset.widgetId,
      inputWidget = inputWidgetId && visibleWidgets().find(widget => widget.id === inputWidgetId);
    if (inputWidget && canvasWidgetInteractive(inputWidget)) return;
    view.classList.remove("is-wheel-navigating");
    state.handToolbarTap = null;
    if (!state.viewMode && state.mode === "hand" && !state.spacePan && !e.altKey && e.button === 0 && !state.touches.size) {
      const point = clientPoint(e),
        resizeTarget = widgetPointerHit(point, e.pointerType, false),
        target = resizeTarget && ["resize", "width", "height"].includes(resizeTarget.hit)
          ? { kind:"widget", object:resizeTarget.widget }
          : handObjectToolbarTargetAtPoint(point);
      if (target) state.handToolbarTap = { id:e.pointerId, target, x:e.clientX, y:e.clientY };
      else {
        selectViewerWidget(null);
        hideHandObjectToolbar({ all:true, animate:false });
      }
    }
    if (e.pointerType === "touch" && canvasPencilWritingActive()) return;
    if (e.pointerType === "mouse" && ![0, 1].includes(e.button)) return;
    if (e.pointerType !== "touch") {
      state.touchPenStart = null;
      if (state.drawing?.pointerType === "touch") finishDrawing("touch");
    }
    e.preventDefault();
    if (state.viewMode) {
      const target = state.viewTool === "select" && !state.spacePan && e.button === 0
        ? canvasWidgetAtEvent(e) : null;
      setWidgetInteraction(null);
      if (target) state.widgetActivationTap = { id:e.pointerId, widget:target, x:e.clientX, y:e.clientY };
      if (e.pointerType === "mouse" && ![0, 1].includes(e.button)) return;
      state.canvasAgentNavigationPointerIds.add(e.pointerId);
      try { screen.setPointerCapture(e.pointerId); } catch {}
      calibrateScreenClientRatio(e, false);
      state.pointers.set(e.pointerId, { x:e.clientX, y:e.clientY });
      if (e.pointerType === "touch") {
        state.touches.set(e.pointerId, { x:e.clientX, y:e.clientY });
        if (state.touches.size >= 2) {
          state.widgetActivationTap = null;
          beginTouchGesture();
          return;
        }
      }
      state.panGesture = { id:e.pointerId, last:{ x:e.clientX, y:e.clientY } };
      setCanvasCursor("grabbing");
      setNavigating(true);
      return;
    }
    if (state.interactingWidgetId && !state.spacePan) {
      state.widgetTouchLastTap = null;
      // The first press outside a live in-place Widget only ends interaction,
      // so leaving a Widget never leaves a stray stroke behind.
      const inPlace = state.widgetInteractionInPlace === true;
      setWidgetInteraction(null);
      if (inPlace) return;
    }
    finishStaleWidgetHostGesture(e);
    if (e.pointerType === "pen") {
      state.touches.clear();
      state.touchGesture = null;
      state.panGesture = null;
    }
    if (Date.now() < state.textInputBlockedUntil) return;
    // Pointer input deliberately returns keyboard ownership to the Canvas.
    // preventDefault above suppresses the browser's normal focus transfer.
    // Skip redundant focus when already focused; when starting a stroke, defer
    // cross-iframe focus until pointerup so click-down never stalls on blur/restyle.
    const wantsCanvasFocus = (e.target === screen || e.target?.classList?.contains("placed-content-input-region"))
      && (document.activeElement !== screen || !document.hasFocus());
    const willDrawOnDown = wantsCanvasFocus && !state.spacePan && !isMousePan(e) && !canvasLassoToolActive()
      && (state.mode === "pen" || state.mode === "eraser" || canvasPenEraserActive(e));
    if (wantsCanvasFocus && !willDrawOnDown) screen.focus({ preventScroll:true });
    else if (willDrawOnDown) state.pendingCanvasFocus = true;
    state.canvasAgentNavigationPointerIds.add(e.pointerId);
    try {
      screen.setPointerCapture(e.pointerId);
    } catch {}
    calibrateScreenClientRatio(e, false);
    const penEraser = canvasPenEraserActive(e),
      handPoint = !penEraser && !state.spacePan && !canvasLassoToolActive() && ["hand", "select"].includes(state.mode) ? clientPoint(e) : null;
    beginCanvasWidgetGestureResetTap(e, handPoint);
    state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (handPoint && e.pointerType !== "touch" && beginHandObjectResize(e, handPoint)) {
      state.handToolbarTap = null;
      return;
    }

    if (handPoint) beginHandObjectFocus(e, handPoint);
    if (penEraser) {
      const input = captureDrawingInput(e);
      beginCanvasPointerAction(e, input.point, { forceEraser:true, inputTransform:input.inputTransform });
      return;
    }
    if (canvasPenButtonLasso(e) && beginPenButtonLasso(e)) return;
    finishPenButtonLassoOutside(e);
    if (e.pointerType === "touch") {
      const touchPoint = clientPoint(e),
        touchTarget = valid(touchPoint) ? handObjectToolbarTargetAtPoint(touchPoint) : null;
      if (touchTarget?.kind === "widget" && state.mode !== "select") showCanvasHint("canvasHintWidgetTouchHand");
      if (touchTarget && (state.mode === "pen" || canvasLassoToolActive() && touchTarget.kind === "widget")
          && !state.touches.size && !e.altKey && widgetHeaderHoverAllowed()) {
        state.handToolbarTap = { id:e.pointerId, target:touchTarget, x:e.clientX, y:e.clientY, headerOnly:true, startedAt:Date.now() };
        if (touchTarget.kind !== "widget") state.widgetTouchLastTap = null;
      } else state.widgetTouchLastTap = null;
      state.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (state.touches.size >= 2) {
        state.touchPenStart = null;
        state.textTap = null;
        state.fillTap = null;
        cancelAreaEraseGesture();
        if (state.pendingGesture) state.pendingGesture = null;
        if (state.widgetGesture) finishWidgetGesture({ pointerId:state.widgetGesture.id });
        if (state.selectedWidgetId) acceptWidgetEdit();
        if (state.imageGesture) finishImageGesture({ pointerId:state.imageGesture.id });
        if (state.animationGesture) finishAnimationGesture({ pointerId: state.animationGesture.id });
        if (state.selectedAnimationId) acceptAnimationEdit();
        finishDrawing("pen");
        beginTouchGesture();
        return;
      }
    }
    if (isMousePan(e) || state.spacePan) {
      if (state.selectedWidgetId) acceptWidgetEdit();
      if (state.selectedAnimationId) acceptAnimationEdit();
      state.panGesture = {
        id: e.pointerId,
        last: { x: e.clientX, y: e.clientY },
      };
      setCanvasCursor("grabbing");
      setNavigating(true);
      return;
    }
    if (state.mode === "select" && beginCanvasObjectSelection(e, handPoint || clientPoint(e))) return;
    const input = captureDrawingInput(e);
    beginCanvasPointerAction(e, input.point, { inputTransform:input.inputTransform });
  }
  screen.addEventListener("pointerdown", handleCanvasPointerDown);
  // The browser often hands over several real pen positions as one move. Drawing only the last one turns a fast circle into
  // corners, so every position is used. Where two positions are still far apart (a fast hand, a slow frame), the ink bends
  // between them the way the stroke was already turning, instead of cutting straight across.
  const DRAWING_BEND_MIN_PX = 8, DRAWING_BEND_STEP_PX = 5, DRAWING_BEND_MAX_STEPS = 12, DRAWING_BEND_MAX_TURN = 0.9, DRAWING_BEND_MIN_TURN = 0.03;
  function addCanvasDrawingPoint(d, p, cssSize) {
    const size = logicalWidth(cssSize);
    state.userRevision++;
    appendLiveInkSample(d, p, size);
    d.last = p;
    d.size = size;
    d.points++;
    if (d.points % 8 === 0) d.trail.push(p);
    d.widthMin = Math.min(d.widthMin, cssSize);
    d.widthMax = Math.max(d.widthMax, cssSize);
    const x1 = Math.min(d.bbox.x, p.x),
      y1 = Math.min(d.bbox.y, p.y),
      x2 = Math.max(d.bbox.x + d.bbox.w, p.x),
      y2 = Math.max(d.bbox.y + d.bbox.h, p.y);
    d.bbox = { x:x1, y:y1, w:x2 - x1, h:y2 - y1 };
  }
  // The points to draw between the last real position and this one. None when they are close, when the stroke goes straight,
  // or when it turns sharply (a corner you meant).
  function canvasDrawingBend(d, from, to) {
    const before = d.inputBefore;
    if (!before) return [];
    const ax = from.x - before.x, ay = from.y - before.y, bx = to.x - from.x, by = to.y - from.y,
      la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!la || lb * state.scale < DRAWING_BEND_MIN_PX) return [];
    const turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by), size = Math.abs(turn);
    if (size < DRAWING_BEND_MIN_TURN || size > DRAWING_BEND_MAX_TURN) return [];
    // It leaves along the line between the old direction and the new, and arrives turned as much again: an arc, if the hand keeps turning.
    const half = turn / 2, cos = Math.cos(half), sin = Math.sin(half),
      sx = bx * cos + by * sin, sy = by * cos - bx * sin,
      ex = bx * cos - by * sin, ey = by * cos + bx * sin,
      steps = Math.max(2, Math.min(DRAWING_BEND_MAX_STEPS, Math.ceil(lb * state.scale / DRAWING_BEND_STEP_PX))), points = [];
    for (let i = 1; i < steps; i++) {
      const t = i / steps, t2 = t * t, t3 = t2 * t,
        h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      points.push({ t, x:h00 * from.x + h10 * sx + h01 * to.x + h11 * ex, y:h00 * from.y + h10 * sy + h01 * to.y + h11 * ey });
    }
    return points;
  }
  function updateActiveCanvasDrawing(e) {
    const d = state.drawing;
    if (!d || d.id !== e.pointerId) return false;
    const old = state.pointers.get(e.pointerId),
      joined = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [],
      inputs = joined.length ? joined : [e];
    let p = d.last;
    beginLiveInkPaint(d);
    try {
      for (const input of inputs) {
        p = drawingClientPoint(d, input);
        const cssSize = d.erase ? state.eraser : pressureWidth(input), from = d.inputLast || d.last;
        if (from && p.x === from.x && p.y === from.y) continue;
        addCanvasDrawingPoint(d, p, cssSize);
        d.inputBefore = from;
        d.inputLast = p;
        d.inputSize = cssSize;
      }
    } finally {
      endLiveInkPaint();
    }
    state.pointers.set(e.pointerId, { x:e.clientX, y:e.clientY });
    commitLiveInkDrawingProgress(d);
    if (d.erase) updateCanvasPointerPreview(e, p);
    d.screenDistance += old ? Math.hypot(e.clientX - old.x, e.clientY - old.y) : 0;
    if (typeof smartSuggestDrawingMoved === "function") smartSuggestDrawingMoved(d);
    return true;
  }
  screen.addEventListener("pointermove", (e) => {
    e.preventDefault();
    state.lastCanvasPointerMoveAt = performance.now();
    if (typeof assistShapePointerMove === "function" && assistShapePointerMove(e)) return;
    const handTap = state.handToolbarTap;
    if (handTap && Math.hypot(e.clientX - handTap.x, e.clientY - handTap.y) > 6) {
      state.handToolbarTap = null;
      state.widgetTouchLastTap = null;
    }
    if (e.pointerType === "touch" && !state.touches.has(e.pointerId)) return;
    // A drag released over a live Widget never sends its pointerup here, so a
    // mouse or pen moving with no button down has ended that Canvas drag.
    // Without this the Canvas, and the Widget on it, follow the bare pointer.
    if (e.pointerType !== "touch" && Number(e.buttons) === 0 && state.panGesture?.id === e.pointerId) {
      end(e);
      return;
    }
    if (state.viewMode) {
      if (!state.pointers.has(e.pointerId)) return;
      const tap = state.widgetActivationTap;
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 6) state.widgetActivationTap = null;
      const old = state.pointers.get(e.pointerId);
      calibrateScreenClientRatio(e, true);
      state.pointers.set(e.pointerId, { x:e.clientX, y:e.clientY });
      if (e.pointerType === "touch") state.touches.set(e.pointerId, { x:e.clientX, y:e.clientY });
      if (state.touches.size >= 2) {
        if (!state.touchGesture) beginTouchGesture();
        updateTouchGesture();
        return;
      }
      if (state.panGesture?.id === e.pointerId && old && canvasPanMovementReady(e)) {
        moveCanvas(e.clientX - old.x, e.clientY - old.y);
        state.panGesture.last = { x:e.clientX, y:e.clientY };
        setNavigating(true);
      }
      return;
    }
    if (e.pointerType === "touch") {
      startPendingTouchInk(e);
      state.touches.set(e.pointerId, { x:e.clientX, y:e.clientY });
    }
    if (updateActiveCanvasDrawing(e)) return;
    updateCanvasWidgetGestureResetTap(e);
    if (finishReleasedWidgetGesture(e)) return;
    const old = state.pointers.get(e.pointerId);
    calibrateScreenClientRatio(e, true);
    state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.panGesture?.id === e.pointerId && (e.pointerType !== "touch" || state.touches.size < 2)) {
      if (old && canvasPanMovementReady(e)) {
        moveCanvas(e.clientX - old.x, e.clientY - old.y);
        state.panGesture.last = { x:e.clientX, y:e.clientY };
        setNavigating(true);
      }
      return;
    }
    updateHandObjectFocus(e);
    if (["hand", "select"].includes(state.mode) && e.pointerType !== "touch" && Number(e.buttons) === 0) {
      const point = clientPoint(e);
      updateHandObjectHover(point);
      syncWidgetResizeCursor(point, e.pointerType);
    }
    updateCanvasPointerPreview(e);
    if (e.pointerType !== "touch") updateWidgetRefinePointer(clientPoint(e));
    if (state.pendingGesture?.id === e.pointerId) {
      updatePendingGesture(e);
      return;
    }
    if (state.widgetGesture?.id === e.pointerId) {
      updateWidgetGesture(e);
      return;
    }
    if (state.imageGesture?.id === e.pointerId) {
      updateImageGesture(e);
      return;
    }
    if (state.animationGesture?.id === e.pointerId) {
      updateAnimationGesture(e);
      return;
    }
    if (state.areaEraseGesture?.id === e.pointerId) {
      updateAreaEraseGesture(e);
      const point = clientPoint(e);
      requestCoordinatesUpdate(point);
      return;
    }
    if (state.selectionGesture?.id === e.pointerId) {
      updateSelectionGesture(e);
      const point = clientPoint(e);
      requestCoordinatesUpdate(point);
      return;
    }
    if (state.fillTap?.id === e.pointerId) {
      const tap = state.fillTap,
        distance = Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY);
      if (distance > 8) {
        state.fillTap = null;
        state.panGesture = { id: e.pointerId, last: { x: e.clientX, y: e.clientY }, started:true };
        setNavigating(true);
      } else return;
    }
    if (state.textTap?.id === e.pointerId) {
      const tap = state.textTap,
        distance = Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY);
      if (distance > 8) {
        state.textTap = null;
        state.panGesture = { id: e.pointerId, last: { x: e.clientX, y: e.clientY }, started:true };
        setNavigating(true);
      } else return;
    }
    if (e.pointerType === "touch") {

      if (state.touches.size >= 2) {
        updateTouchGesture();
        return;
      }
      return;
    }
  });
  function finishHandCanvasTap(e) {
    const handTap = state.handToolbarTap;
    if (handTap?.id === e.pointerId) {
      state.handToolbarTap = null;
      if (e.type !== "pointerup" || state.viewMode || state.spacePan || state.touches.size > 1
          || Math.hypot(e.clientX - handTap.x, e.clientY - handTap.y) > 6) {
        state.widgetTouchLastTap = null;
        return;
      }
      if (handTap.headerOnly) {
        // Finger taps reveal the existing controls of every editable object.
        // Hosted Widgets keep the passive header used by mouse hover.
        const previous = state.widgetTouchLastTap;
        state.widgetTouchLastTap = null;
        if ((state.mode === "pen" || canvasLassoToolActive() && handTap.target.kind === "widget") && widgetHeaderHoverAllowed()) {
          if (handTap.target.kind === "widget") {
            const widget = handTap.target.object, now = Date.now();
            if (e.pointerType === "touch" && !widget.pending && now - handTap.startedAt <= WIDGET_TOUCH_DOUBLE_TAP_MS) {
              if (previous?.widget === widget && now - previous.time <= WIDGET_TOUCH_DOUBLE_TAP_MS
                  && Math.hypot(e.clientX - previous.x, e.clientY - previous.y) <= WIDGET_TOUCH_DOUBLE_TAP_PX
                  && enterWidgetInteraction(widget)) return;
              state.widgetTouchLastTap = { widget, time:now, x:e.clientX, y:e.clientY };
            }
            showWidgetHeader(widget, null);
          }
          else showHandObjectToolbar(handTap.target.kind, handTap.target.object);
        }
      } else if (state.mode === "hand") {
        if (!selectViewerWidget(handTap.target.kind === "widget" ? handTap.target.object : null)) {
          showHandObjectToolbar(handTap.target.kind, handTap.target.object);
        }
      }
    }
  }
  function flushPendingCanvasFocus() {
    if (!state.pendingCanvasFocus) return;
    state.pendingCanvasFocus = false;
    if (document.activeElement !== screen || !document.hasFocus()) screen.focus({ preventScroll:true });
  }
  function end(e) {
    flushPendingCanvasFocus();
    if (typeof assistShapePointerUp === "function" && assistShapePointerUp(e)) return;
    if (e.pointerType === "touch") {
      startPendingTouchInk(e);
      if (state.drawing?.id === e.pointerId) {
        if (e.type === "pointerup") updateActiveCanvasDrawing(e);
        finishDrawing("touch");
      }
    }
    finishHandCanvasTap(e);
    const activation = state.widgetActivationTap;
    if (activation?.id === e.pointerId) {
      state.widgetActivationTap = null;
      if (e.type === "pointerup" && Math.hypot(e.clientX - activation.x, e.clientY - activation.y) <= 6 && state.touches.size <= 1) {
        enterWidgetInteraction(activation.widget);
      }
    }
    finishCanvasNavigationPreview();
    if (coordinatesUpdatePending) flushCoordinatesUpdate();
    if (state.viewMode) {
      state.pointers.delete(e.pointerId);
      canvasAgentNavigationPointerDidEnd(e.pointerId);
      if (e.pointerType === "touch") state.touches.delete(e.pointerId);
      state.touchGesture = null;
      if (e.pointerType === "touch" && state.touches.size === 1) {
        const [id, point] = state.touches.entries().next().value;
        state.panGesture = { id, last:point };
      } else if (state.panGesture?.id === e.pointerId || !state.touches.size) state.panGesture = null;
      if (!state.panGesture) {
        setCanvasCursor("grab");
        setNavigating(false);
      }
      return;
    }
    state.pointers.delete(e.pointerId);
    canvasAgentNavigationPointerDidEnd(e.pointerId);
    finishHandObjectFocus(e);
    if (e.pointerType === "touch") {
      state.touches.delete(e.pointerId);
      finishWidgetRefineTouch(`canvas-touch:${e.pointerId}`);
    }
    finishCanvasWidgetGestureResetTap(e);
    if (e.pointerType === "touch" && state.handGestureIncludesWidget) {
      if (!state.touches.size && !state.handWidgetPointerIds.size) state.handGestureIncludesWidget = false;
      state.touchGesture = null;
      state.panGesture = null;
      if (!state.touches.size) setNavigating(false);
      return;
    }
    if (state.widgetGesture?.id === e.pointerId) {
      finishWidgetGesture(e);
      return;
    }
    if (state.imageGesture?.id === e.pointerId) {
      finishImageGesture(e);
      return;
    }
    if (state.pendingGesture?.id === e.pointerId) {
      if (!finishPendingCopy(e)) {
        if (state.pendingGesture.armed) resetCanvasCursor();
        state.pendingGesture = null;
      }
      if (e.pointerType === "touch") {
        state.touchGesture = null;
        if (state.touches.size === 1) {
          const [id, p] = state.touches.entries().next().value;
          state.panGesture = { id, last: p };
        } else state.panGesture = null;
        if (!state.touches.size) setNavigating(false);
      }
      return;
    }
    if (state.animationGesture?.id === e.pointerId) {
      finishAnimationGesture(e);
      return;
    }
    if (state.areaEraseGesture?.id === e.pointerId) {
      finishAreaEraseGesture(e);
      if (e.pointerType === "touch") {
        state.touchGesture = null;
        state.panGesture = null;
        if (!state.touches.size) setNavigating(false);
      }
      return;
    }
    if (state.selectionGesture?.id === e.pointerId) {
      const lassoing = state.selectionGesture.hit === "lasso";
      finishSelectionGesture(e);
      if (lassoing && state.selection?.phase === "active") noteLassoCaptured();
      if (lassoPenButtonReturn) lassoPenButtonContextUntil = performance.now() + 600;
      return;
    }
    if (state.fillTap?.id === e.pointerId) {
      const tap = state.fillTap;
      state.fillTap = null;
      if (e.type !== "pointercancel" && state.mode === "fill" && !state.touches.size) fillInkAt(tap.point);
      state.touchGesture = null;
      state.panGesture = null;
      if (!state.touches.size) setNavigating(false);
      return;
    }
    if (state.textTap?.id === e.pointerId) {
      const tap = state.textTap;
      state.textTap = null;
      if (e.type !== "pointercancel" && state.mode === "text") createTextEditor(tap.point);
      state.touchGesture = null;
      state.panGesture = null;
      if (!state.touches.size) setNavigating(false);
      return;
    }
    if (e.pointerType === "touch") {
      state.touchGesture = null;
      if (state.touches.size === 1) {
        const [id, p] = state.touches.entries().next().value;
        state.panGesture = { id, last: p };
      } else state.panGesture = null;
      if (!state.touches.size) setNavigating(false);
      return;
    }
    if (state.panGesture?.id === e.pointerId) {
      state.panGesture = null;
      resetCanvasCursor();
      setNavigating(false);
      return;
    }
    if (state.drawing?.id === e.pointerId) {
      const wasErasing = state.drawing.erase;
      finishDrawing(e.pointerType);
      if (wasErasing && state.pointerPreview) {
        state.pointerPreview = null;
        requestInteractionLayerRender();
      }
    }
  }
  screen.addEventListener("pointerup", end);
  screen.addEventListener("pointercancel", end);
  // While the Canvas is being dragged, Widgets let the pointer pass through.
  // A live Widget's page is its own document: once the pointer crossed it the
  // Canvas lost the drag (it stopped moving) and its release.
  function syncCanvasPanning() {
    view.classList.toggle("canvas-panning", Boolean(state.panGesture));
  }
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(type, syncCanvasPanning);
  screen.addEventListener("lostpointercapture", (event) => {
    if (event.pointerType === "touch" && (state.touchPenStart?.event.pointerId === event.pointerId || state.drawing?.id === event.pointerId)) {
      state.touchPenStart = null;
      if (state.drawing?.id === event.pointerId) finishDrawing("touch");
      flushPendingCanvasFocus();
      state.touches.delete(event.pointerId);
      state.pointers.delete(event.pointerId);
    }
    if (state.handToolbarTap?.id === event.pointerId) {
      state.handToolbarTap = null;
      state.widgetTouchLastTap = null;
    }
  });
  window.addEventListener("blur", () => { state.widgetTouchLastTap = null; state.handToolbarTap = null; });
  // Capture releases even when an overlay consumes the event or capture is lost.
  window.addEventListener("pointermove", finishReleasedWidgetGesture, true);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) {
    window.addEventListener(type, finishInterruptedWidgetGesture, type !== "blur");
  }
  document.addEventListener("visibilitychange", finishInterruptedWidgetGesture);
  const finishCanvasAgentNavigationPointer = (event) => canvasAgentNavigationPointerDidEnd(event.pointerId);
  window.addEventListener("pointerup", finishCanvasAgentNavigationPointer, true);
  window.addEventListener("pointercancel", finishCanvasAgentNavigationPointer, true);
  screen.addEventListener("lostpointercapture", finishCanvasAgentNavigationPointer);
  screen.addEventListener("pointerleave", () => {
    cancelCanvasWidgetGestureResetTap();
    updateHandObjectHover(null);
    if (!state.widgetGesture) resetCanvasCursor();
    if (!state.pointerPreview) return;
    state.pointerPreview = null;
    requestInteractionLayerRender();
  });
  view.addEventListener("pointerleave", () => {
    updateHandObjectHover(null);
    updateWidgetRefinePointer(null);
  });
  // The viewport context menu is owned by canvas-navigation.js: it suppresses
  // the native menu and opens the Widget toolbar when one is under the pointer.
  // Zoom keys and pinch are caught at the window on the way down, so floating
  // Canvas toolbars outside #viewport, topbar/modal chrome, and panels that
  // stop wheel propagation can never hand them to the browser's page zoom.
  window.addEventListener("wheel", event => { if (event.ctrlKey || event.metaKey) handleCanvasWheel(event); }, { passive:false, capture:true });
  view.addEventListener("wheel", event => { if (!event.ctrlKey && !event.metaKey) handleCanvasWheel(event); }, { passive:false });
  window.addEventListener("gesturestart", beginCanvasTrackpadGesture, { passive:false, capture:true });
  window.addEventListener("gesturechange", updateCanvasTrackpadGesture, { passive:false, capture:true });
  window.addEventListener("gestureend", endCanvasTrackpadGesture, { passive:false, capture:true });
  canvasNavigationLock.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  canvasNavigationLock.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setCanvasNavigationLocked(!state.navigationLocked);
    void window.PenEchoStudioNavigator?.flushMcpFollow?.();
  });
  function enterAIDraftHandMode() {
    if (state.mode !== "select" && state.aiDraftReturnMode === null) state.aiDraftReturnMode = state.mode;
    state.pendingHistoryRestored = false;
    if (state.mode !== "select") setCanvasMode("select", {
      preserveSelection:true,
      skipDraftFinalize:true,
      preserveWidgetRefinement:true,
    });
  }
  function finishAIDraftHandMode() {
    if (state.pending || state.pendingWidget || state.imageEdit) return;
    const returnMode = state.aiDraftReturnMode;
    state.aiDraftReturnMode = null;
    state.pendingHistoryRestored = false;
    if (returnMode && state.mode === "select") setCanvasMode(returnMode, {
      preserveSelection:true,
      skipDraftFinalize:true,
      preserveWidgetRefinement:true,
    });
  }
  function updateEraserToolUI() {
    if (!eraserToolButton) return;
    const area = state.eraserMode === "area-eraser",
      key = area ? "areaEraser" : "eraser";
    eraserToolButton.dataset.i18nAria = key;
    eraserToolButton.dataset.i18nTitle = key;
    eraserToolButton.dataset.activeEraser = state.eraserMode;
    eraserToolButton.setAttribute("aria-label", t(key));
    eraserToolButton.setAttribute("title", t(key));
    eraserFreehandButton?.setAttribute("aria-checked", String(!area));
    eraserAreaButton?.setAttribute("aria-checked", String(area));
  }
  function showEraserToolMenu(focus = false) {
    if (!eraserToolMenu || !eraserToolButton) return;
    clearTimeout(eraserToolMenuTimer);
    eraserToolMenu.hidden = false;
    eraserToolButton.setAttribute("aria-expanded", "true");
    updateEraserToolUI();
    positionToolbarPopover("#eraserToolControl", "#eraserToolMenu", { align:"center", gap:6 });
    requestAnimationFrame(positionOpenToolbarPopovers);
    if (focus) (state.eraserMode === "area-eraser" ? eraserAreaButton : eraserFreehandButton)?.focus({ preventScroll:true });
    eraserToolMenuTimer = setTimeout(() => hideEraserToolMenu(), ERASER_TOOL_MENU_MS);
  }
  function hideEraserToolMenu(options) {
    options ||= {};
    clearTimeout(eraserToolMenuTimer);
    eraserToolMenuTimer = 0;
    if (!eraserToolMenu || eraserToolMenu.hidden) return;
    const restoreFocus = options.restoreFocus || eraserToolMenu.contains(document.activeElement);
    eraserToolMenu.hidden = true;
    eraserToolButton?.setAttribute("aria-expanded", "false");
    if (restoreFocus) eraserToolButton?.focus({ preventScroll:true });
  }
  function selectEraserMode(mode, options) {
    options ||= {};
    if (!["eraser", "area-eraser"].includes(mode)) return;
    state.eraserMode = mode;
    updateEraserToolUI();
    selectCanvasToolMode(mode, { showHint:true });
    if (options.keepMenuOpen) showEraserToolMenu();
  }
