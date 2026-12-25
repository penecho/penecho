// Fingers, palm and pen told apart.
// Pointer and control bindings, portable snapshots, and application startup.
  // Observe the panels themselves: they can close by Escape, outside click,
  // timeout, or a tool change, and may be reparented for toolbar positioning.
  const toolbarHintObserver = new MutationObserver(() => syncCanvasHintVisibility());
  for (const panel of document.querySelectorAll("#eraserToolMenu, #inkColorPopover, #autoDelayPopover, #effortPopover")) {
    toolbarHintObserver.observe(panel, { attributes:true, attributeFilter:["hidden"] });
  }
  for (const type of ["beforetoggle", "toggle"]) document.querySelector("#penSizePopover")?.addEventListener(type, event => {
    canvasHintNativePopoverOpen = event.newState === "open";
    if (event.newState === "open" && document.body.dataset.shellDockLayout === "left-rail") {
      const trigger = document.querySelector("#penSizeTrigger");
      const pop = event.currentTarget;
      if (trigger && pop) {
        requestAnimationFrame(() => {
          const scale = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
          const rect = trigger.getBoundingClientRect();
          const popH = pop.offsetHeight || 64;
          const top = Math.max(56, Math.min(window.innerHeight / scale - popH - 12, (rect.top + rect.height / 2) / scale - popH / 2));
          pop.style.setProperty("--pe-shell-pen-size-top", `${Math.round(top)}px`);
        });
      }
    }
    syncCanvasHintVisibility();
  });
  const toolbarAssistLayer = document.querySelector("#smartSuggestLayer");
  if (toolbarAssistLayer) toolbarHintObserver.observe(toolbarAssistLayer, { childList:true, subtree:true, attributes:true, attributeFilter:["data-mode"] });
  document.addEventListener("pointerdown", unselectTextEditorsOutside, true);
  document.addEventListener("focusin", unselectTextEditorsOutside, true);
  window.addEventListener("blur", unselectTextEditorsOutside);
  const ERASER_TOOL_MENU_MS = 5000;
  const lassoHintButton = document.querySelector("#lassoToolBtn");
  let lassoToolHintTimer = null;
  let lassoToolPointer = null, lassoPreviewCancelledPointer = null;
  function matchesLassoPointer(point, event) {
    return point && point.x === event.clientX && point.y === event.clientY;
  }
  function stopLassoButtonAnimation() {
    clearTimeout(lassoToolHintTimer);
    lassoHintButton?.classList.remove("lasso-preview", "lasso-shimmer");
  }
  function previewLassoButton(event) {
    if (event.pointerType === "touch") return;
    lassoToolPointer = { x:event.clientX, y:event.clientY };
    // Tool layout changes can re-enter the button without moving the pointer.
    if (matchesLassoPointer(lassoPreviewCancelledPointer, event)) return;
    lassoPreviewCancelledPointer = null;
    lassoHintButton.classList.add("lasso-preview");
    clearTimeout(lassoToolHintTimer);
    lassoToolHintTimer = setTimeout(() => showLassoGuidance("canvasHintLassoDiscover"), 400);
  }
  lassoHintButton?.addEventListener("pointerenter", previewLassoButton);
  lassoHintButton?.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    lassoToolPointer = { x:event.clientX, y:event.clientY };
    if (lassoPreviewCancelledPointer) previewLassoButton(event);
  });
  lassoHintButton?.addEventListener("pointerleave", event => {
    stopLassoButtonAnimation();
    if (!matchesLassoPointer(lassoPreviewCancelledPointer, event)) lassoPreviewCancelledPointer = null;
  });
  for (const type of ["pointerdown", "click", "blur"]) lassoHintButton?.addEventListener(type, stopLassoButtonAnimation);
  lassoHintButton?.addEventListener("focus", () => {
    if (lassoHintButton.matches(":focus-visible")) {
      lassoHintButton.classList.add("lasso-preview");
      showLassoGuidance("canvasHintLassoDiscover");
    }
  });
  // Lasso discovery. The button keeps a "new" dot until the first real lasso,
  // shimmers once per session (at most LASSO_NUDGE_MAX times) after enough
  // writing to be worth circling, and the pen's side button lassos from any
  // tool, returning to that tool when the selection closes.
  const LASSO_DISCOVERY_KEY = "penecho-lasso-discovery-v1", LASSO_NUDGE_STROKES = 10, LASSO_NUDGE_MAX = 3;
  const lassoDiscovery = (() => {
    try { return { uses:0, nudges:0, ...JSON.parse(localStorage.getItem(LASSO_DISCOVERY_KEY) || "{}") }; }
    catch { return { uses:0, nudges:0 }; }
  })();
  let lassoNudgeStrokes = 0, lassoNudgedThisSession = false, lassoPenButtonReturn = null, lassoPenButtonContextUntil = 0;
  function saveLassoDiscovery() {
    try { localStorage.setItem(LASSO_DISCOVERY_KEY, JSON.stringify(lassoDiscovery)); }
    catch {}
  }
  function syncLassoDiscoveryBadge() {
    if (!lassoHintButton) return;
    if (lassoDiscovery.uses > 0) delete lassoHintButton.dataset.lassoDiscovery;
    else lassoHintButton.dataset.lassoDiscovery = "new";
  }
  function playLassoShimmer() {
    if (!lassoHintButton || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    lassoHintButton.classList.remove("lasso-shimmer");
    void lassoHintButton.offsetWidth;
    lassoHintButton.classList.add("lasso-shimmer");
  }
  lassoHintButton?.addEventListener("animationend", event => {
    if (event.animationName === "lasso-shimmer") lassoHintButton.classList.remove("lasso-shimmer");
  });
  function showLassoHintWithFallback(key, values = null) {
    showCanvasHint({ key, values });
    if (canvasHint && !canvasHint.hidden && canvasHint.scrollWidth > canvasHint.clientWidth) showCanvasHint({ key:`${key}Compact`, values });
  }
  function noteLassoCaptured() {
    const first = !lassoDiscovery.uses;
    lassoDiscovery.uses = (lassoDiscovery.uses || 0) + 1;
    saveLassoDiscovery();
    syncLassoDiscoveryBadge();
    if (first || lassoPenButtonReturn && lassoDiscovery.uses <= 3) showLassoHintWithFallback("canvasHintLassoCaptured");
  }
  function noteInkForLassoNudge() {
    if (lassoDiscovery.uses || lassoNudgedThisSession || lassoDiscovery.nudges >= LASSO_NUDGE_MAX || state.viewMode || state.mode !== "pen") return;
    if (++lassoNudgeStrokes < LASSO_NUDGE_STROKES) return;
    lassoNudgedThisSession = true;
    lassoDiscovery.nudges = (lassoDiscovery.nudges || 0) + 1;
    saveLassoDiscovery();
    // Wait for a pause in writing so the cue never lands mid-stroke, and let
    // the Suggest Bar settle first.
    let idleSince = 0;
    const show = () => {
      if (state.viewMode || state.mode !== "pen" || state.selection || lassoDiscovery.uses) return;
      if (state.drawing) idleSince = 0;
      else idleSince ||= performance.now();
      if (!idleSince || performance.now() - idleSince < 1600) { setTimeout(show, 200); return; }
      playLassoShimmer();
      showLassoHintWithFallback("canvasHintLassoNudge", { shortcut:"V" });
    };
    setTimeout(show, 200);
  }
  syncLassoDiscoveryBadge();
  function canvasPenButtonLasso(event) {
    return event?.pointerType === "pen" && (Number(event.button) === 2 || (Number(event.buttons) & 2) === 2);
  }
  function beginPenButtonLasso(event) {
    const returnMode = canvasToolMode(state.mode);
    if (state.viewMode || !["pen", "eraser", "area-eraser", "text"].includes(returnMode) || state.pending || state.pendingWidget || state.selection) return false;
    const input = captureDrawingInput(event);
    if (!valid(input.point)) return false;
    if (!selectCanvasToolMode("select")) return false;
    lassoPenButtonReturn = returnMode;
    lassoPenButtonContextUntil = performance.now() + 1500;
    deselectAnimation();
    handleSelectionPointerDown(event, input.point);
    watchPenButtonLasso();
    return true;
  }
  // After a side-button lasso, writing outside the selection closes it and
  // goes straight back to the previous tool instead of starting a new lasso.
  function finishPenButtonLassoOutside(event) {
    const selection = state.selection, returnMode = lassoPenButtonReturn;
    if (!returnMode || event.pointerType === "touch" || canvasPenButtonLasso(event) || state.mode !== "select") return false;
    if (selection?.phase !== "active" || selectionAIBusy(selection) || selectionHit(selection, event)) return false;
    commitSelection();
    lassoPenButtonReturn = null;
    return selectCanvasToolMode(returnMode);
  }
  function watchPenButtonLasso() {
    setTimeout(() => {
      const returnMode = lassoPenButtonReturn;
      if (!returnMode) return;
      // Another tool was chosen meanwhile: keep it.
      if (state.mode !== "select") { lassoPenButtonReturn = null; return; }
      if (state.selection || state.selectionGesture || state.pending || state.pendingWidget || state.drawing) { watchPenButtonLasso(); return; }
      lassoPenButtonReturn = null;
      selectCanvasToolMode(returnMode);
    }, 250);
  }
  // A side-button press can also raise a context menu on release.
  window.addEventListener("contextmenu", event => {
    if (performance.now() < lassoPenButtonContextUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  const WIDGET_TOUCH_DOUBLE_TAP_MS = 400;
  const WIDGET_TOUCH_DOUBLE_TAP_PX = 24;
  let eraserToolMenuTimer = 0;
  const CANVAS_PALM_RELEASE_MS = 700;
  const CANVAS_TOUCH_PAN_START_PX = 8;
  const canvasPalmRejectedTouches = new Set();
  let canvasPalmLastPenAt = -Infinity;
  // Keep pen ownership through hover and short gaps between strokes. A rejected
  // contact cannot become navigation until it lifts and starts a new gesture.
  function canvasPencilWritingActive() {
    return state.drawing?.pointerType === "pen";
  }
  function canvasExplicitTouchNavigation() {
    return state.mode === "hand" || state.viewMode || state.spacePan;
  }
  function canvasTouchLooksLikePalm(event) {
    const width = Number(event.width) || 1, height = Number(event.height) || 1;
    // Contact geometry is in CSS pixels; unsupported hardware reports 1.
    // iPadOS reports a normal fingertip around 32-56 CSS px (2 * majorRadius),
    // so only clearly palm-sized contacts are rejected as palms.
    return Math.max(width, height) >= 88 || Math.min(width, height) >= 68;
  }
  function cancelCanvasPalmTouch(pointerId) {
    canvasPalmRejectedTouches.add(pointerId);
    if (state.touchPenStart?.event.pointerId === pointerId) state.touchPenStart = null;
    if (state.drawing?.pointerType === "touch" && state.drawing.id === pointerId) finishDrawing("touch");
    state.pointers.delete(pointerId);
    canvasAgentNavigationPointerDidEnd(pointerId);
    state.touches.delete(pointerId);
    state.widgetTouchLastTap = null;
    if (state.handToolbarTap?.id === pointerId) state.handToolbarTap = null;
    if (state.widgetActivationTap?.id === pointerId) state.widgetActivationTap = null;
    if (state.textTap?.id === pointerId) state.textTap = null;
    if (state.fillTap?.id === pointerId) state.fillTap = null;
    if (state.areaEraseGesture?.id === pointerId) cancelAreaEraseGesture();
    finishHandObjectFocus({ pointerId });
    finishWidgetRefineTouch(`canvas-touch:${pointerId}`);
    if (state.panGesture?.id === pointerId || state.touchGesture?.ids.includes(pointerId)) {
      state.panGesture = null;
      state.touchGesture = null;
      finishCanvasNavigationPreview();
      resetCanvasCursor();
      setNavigating(false);
    }
  }
  function observeCanvasPenForPalmRejection(event) {
    if (event.pointerType !== "pen" || !canvasNavigationSurface(event.target)) return;
    canvasPalmLastPenAt = performance.now();
    if (event.type === "pointerdown" || !canvasExplicitTouchNavigation()) {
      for (const pointerId of state.touches.keys()) cancelCanvasPalmTouch(pointerId);
    }
  }
  function rejectTouchDuringPencilWriting(event) {
    if (event.pointerType !== "touch") return;
    const ending = ["pointerup", "pointercancel", "lostpointercapture"].includes(event.type),
      rejected = canvasPalmRejectedTouches.has(event.pointerId),
      canvasTouch = canvasNavigationSurface(event.target),
      penNearby = performance.now() - canvasPalmLastPenAt < CANVAS_PALM_RELEASE_MS;
    if (!rejected && (ending || !canvasPencilWritingActive()
        && (!canvasTouch || !canvasTouchLooksLikePalm(event) && (!penNearby || canvasExplicitTouchNavigation())))) return;
    cancelCanvasPalmTouch(event.pointerId);
    if (ending && event.type !== "lostpointercapture") canvasPalmRejectedTouches.delete(event.pointerId);
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function resetCanvasPalmRejection(event) {
    if (event.type === "visibilitychange" && !document.hidden) return;
    for (const pointerId of state.touches.keys()) cancelCanvasPalmTouch(pointerId);
    canvasPalmRejectedTouches.clear();
    canvasPalmLastPenAt = -Infinity;
  }
  function canvasPanMovementReady(event) {
    if (event.pointerType !== "touch") return true;
    const gesture = state.panGesture;
    if (!gesture || gesture.started) return Boolean(gesture);
    if (Math.hypot(event.clientX - gesture.last.x, event.clientY - gesture.last.y) < CANVAS_TOUCH_PAN_START_PX) return false;
    gesture.started = true;
    return true;
  }
  function finishInterruptedPencilWriting(event) {
    if (event.type === "visibilitychange" && !document.hidden) return;
    if (event.type === "pointerdown" && event.pointerType === "touch") return;
    const all = ["blur", "pagehide", "visibilitychange", "pointerdown"].includes(event.type),
      released = event.type !== "pointermove" || event.pointerType === "pen" && Number(event.buttons) === 0;
    if (!released) return;
    const drawing = state.drawing;
    if (drawing?.pointerType === "pen" && (all || drawing.id === event.pointerId)) {
      state.pointers.delete(drawing.id);
      canvasAgentNavigationPointerDidEnd(drawing.id);
      finishDrawing("pen");
      if (drawing.erase) {
        state.pointerPreview = null;
        requestInteractionLayerRender();
      }
    }
  }
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) {
    window.addEventListener(type, observeCanvasPenForPalmRejection, true);
  }
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
    window.addEventListener(type, rejectTouchDuringPencilWriting, { capture:true, passive:false });
  }
  // iPad: a Pencil drag that the page does not claim becomes a text selection
  // (the whole Canvas turns blue) and the strokes stop arriving. Pointer events
  // still fire after the touch is claimed, so drawing is unchanged.
  view.addEventListener("touchstart", event => {
    if (canvasNavigationSurface(event.target) && [...event.changedTouches].some(touch => touch.touchType === "stylus")) event.preventDefault();
  }, { passive:false });
  // Tablet/iPad browsers: WebKit does not suppress native scroll/overscroll or
  // chrome-reveal gestures via pointermove preventDefault(). Claim touchmove on
  // the Canvas navigation surface while leaving interactive widgets and panels free.
  view.addEventListener("touchmove", event => {
    if (canvasNavigationSurface(event.target)) event.preventDefault();
  }, { passive:false });
  view.addEventListener("selectstart", event => {
    const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
    if (target && canvasNavigationSurface(target)) event.preventDefault();
  });
  for (const type of ["blur", "pagehide"]) window.addEventListener(type, resetCanvasPalmRejection);
  document.addEventListener("visibilitychange", resetCanvasPalmRejection);
  for (const type of ["pointerdown", "pointerup", "pointercancel", "lostpointercapture", "pointermove", "blur", "pagehide"]) {
    window.addEventListener(type, finishInterruptedPencilWriting, true);
  }
  document.addEventListener("visibilitychange", finishInterruptedPencilWriting);
  function canvasPenEraserActive(event) {
    return event?.pointerType === "pen"
      && (Number(event.button) === 5 || (Number(event.buttons) & 32) === 32);
  }
  function updateCanvasPointerPreview(event, point = null) {
    const drawing = state.drawing,
      eraserPointer = drawing ? drawing.erase && drawing.id === event.pointerId : state.mode === "eraser",
      next = eraserPointer && event.pointerType !== "touch"
        ? point || clientPoint(event)
        : null,
      preview = next && valid(next) ? next : null,
      changed = Boolean(preview) !== Boolean(state.pointerPreview)
        || preview && (!state.pointerPreview || Math.abs(preview.x - state.pointerPreview.x) > 0.01 || Math.abs(preview.y - state.pointerPreview.y) > 0.01);
    if (!changed) return;
    state.pointerPreview = preview;
    requestInteractionLayerRender();
  }
