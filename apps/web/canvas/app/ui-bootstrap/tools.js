// Choosing a tool.
  function syncCanvasModePresentation() {
    const mode = state.mode,
      eraserMode = ["eraser", "area-eraser"].includes(mode),
      button = eraserMode ? eraserToolButton : document.querySelector(`[data-mode="${mode}"]`);
    if (!button) return false;
    // A retained hover or keyboard focus must not restart the old tool's cue.
    if (document.body?.getAttribute("data-canvas-mode") !== mode) {
      lassoPreviewCancelledPointer = lassoToolPointer;
      stopLassoButtonAnimation();
    }
    document.body?.setAttribute("data-canvas-mode", mode);
    if (typeof canvasAgentScheduleToolbarLayout === "function") canvasAgentScheduleToolbarLayout();
    view.classList.toggle("hand-mode", mode === "hand");
    syncCanvasNavigation();
    document.querySelectorAll("[data-mode]").forEach((item) => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-pressed", String(item === button));
    });
    updateEraserToolUI();
    resetCanvasCursor();
    return true;
  }
  function setCanvasMode(mode, options) {
    options ||= {};
    state.widgetTouchLastTap = null;
    if (mode !== state.mode || state.interactingWidgetId) setWidgetInteraction(null, { restoreTool:false });
    const eraserMode = ["eraser", "area-eraser"].includes(mode),
      button = eraserMode ? eraserToolButton : document.querySelector(`[data-mode="${mode}"]`);
    if (!button) return;
    if (mode !== state.mode) {
      state.touchPenStart = null;
      if (state.drawing) finishDrawing(state.drawing.pointerType);
    }
    if (state.widgetGesture) finishInterruptedWidgetGesture({ type:"tool-change" });
    if (eraserMode) {
      state.eraserMode = mode;
      localStorage.setItem(ERASER_MODE_STORAGE_KEY, mode);
    }
    if (state.areaEraseGesture) cancelAreaEraseGesture();
    hideEraserToolMenu();
    const finalizingPendingWidgetForEraser = eraserMode && ["hand", "select", "pen"].includes(state.mode)
      && !options.skipDraftFinalize && Boolean(state.pendingWidget);
    if (finalizingPendingWidgetForEraser) {
      state.aiDraftReturnMode = null;
      state.pendingHistoryRestored = false;
      acceptPendingWidget({ restoreMode:false, allowRevisionMismatch:true });
    }
    const staysInWidgetRefineModes = ["pen", "hand"].includes(state.mode) && ["pen", "hand"].includes(mode);
    if (mode !== state.mode && !staysInWidgetRefineModes && !options.preserveWidgetRefinement && (activeWidgetRefinement() || state.pendingWidgetReplacement)) {
      state.aiDraftReturnMode = null;
      state.pendingHistoryRestored = false;
      if (state.pendingWidgetReplacement) acceptPendingWidget({ restoreMode:false });
      else cancelWidgetRefinement("widget-refine-tool-change", { restoreMode:false });
    }
    const leavingDraftHand = state.mode === "select" && mode !== "select" && !options.skipDraftFinalize && (state.pending || state.pendingWidget);
    let deferredSelectionCommit = false;
    if (leavingDraftHand) {
      state.aiDraftReturnMode = null;
      state.pendingHistoryRestored = false;
      if (state.pending) acceptPending({ restoreMode:false });
      if (state.pendingWidgetReplacement) acceptPendingWidget({ restoreMode:false });
      else if (state.pendingWidget) acceptPendingWidget({ restoreMode:false });
    }
    if (!options.preserveSelection && mode !== "select" && state.selection && (state.mode === "select" || leavingDraftHand)) {
      if (selectionAIBusy(state.selection)) {
        if (leavingDraftHand) deferredSelectionCommit = true;
        else {
          setStatusKey(selectionAIStatusKey(state.selection));
          return;
        }
      } else commitSelection();
    }
    if (state.mode === "select" && mode !== "select") {
      hideHandObjectToolbar({ animate:false, all:true });
      state.handHoverKey = null;
      state.handPointerFocusKeys.clear();
      state.handToolbarOperationPointers.clear();
      state.handWidgetPointerIds.clear();
      state.handGestureIncludesWidget = false;
      for (const editor of [...state.textEditors.values()]) void confirmTextEditor(editor);
      if (state.widgetEdit) acceptWidgetEdit();
      if (state.imageEdit) {
        state.aiDraftReturnMode = null;
        state.imageHandReturnMode = null;
        acceptImageEdit();
      }
      if (state.animationEdit) acceptAnimationEdit();
    }
    if (mode === "hand") {
      clearTimeout(state.timer);
      state.timer = 0;
      hideAutoDelayControl();
    }
    if (state.mode !== "select") state.widgetReturnMode = state.mode;
    state.mode = mode;
    if (mode !== "select") state.widgetReturnMode = mode;
    updateAutoControl();
    if (mode !== "pen") updateWidgetRefinePointer(null);
    else refreshWidgetRefineHoverCandidate();
    if (mode !== "eraser") state.pointerPreview = null;
    if (mode !== "select") deselectAnimation();
    syncCanvasModePresentation();
    requestInteractionLayerRender();
    if (mode === "hand") setNavigating(true);
    if (mode === "hand" && options.showHint && !state.busy) {
      showHandStatusHint("hand-mode", ["handAutoAIManual", "handAutoAIResume"]);
    }
    if (options.showHint && mode === "pen" && canvasGuestAiRestricted()) {
      showCanvasGuestAiHint();
    } else if (options.showHint) {
      const shortcutHints = {
        save:keyboardShortcutCanvasHint("save-canvas", "canvasHintShortcutSave"),
        undoRedo:keyboardShortcutUndoRedoHint(),
        library:keyboardShortcutCanvasHint("canvas-library", "canvasHintShortcutLibrary"),
        fullscreen:keyboardShortcutCanvasHint("toggle-fullscreen", "canvasHintShortcutFullscreen"),
        settings:keyboardShortcutCanvasHint("open-settings", "canvasHintShortcutSettings"),
      };
      const hintKey = {
        pen:[shortcutHints.save, shortcutHints.undoRedo, "canvasHintMcp"],
        hand:["canvasHintHand", "canvasHintHandAlt", shortcutHints.library, shortcutHints.fullscreen],
        select:["canvasHintLasso", "canvasHintLassoAlt", shortcutHints.undoRedo],
        text:["canvasHintText", "canvasHintTextAlt", shortcutHints.save],
        eraser:["canvasHintEraser", "canvasHintEraserAlt"],
        fill:["canvasHintFill", "canvasHintFillAlt"],
        "area-eraser":["canvasHintAreaEraser", "canvasHintAreaEraserAlt", shortcutHints.undoRedo, shortcutHints.settings],
      }[mode];
      if (mode === "select") showLassoCanvasHint(shortcutHints.undoRedo);
      else if (hintKey) showCanvasHint(hintKey);
    }
    if (deferredSelectionCommit) queueMicrotask(() => {
      if (state.mode === mode && state.selection && !selectionAIBusy(state.selection)) commitSelection();
    });
  }
  function canvasToolMode(mode) {
    return ["hand", "pen", "select", "text", "eraser", "fill", "area-eraser"].includes(mode) ? mode : "";
  }
  function selectCanvasToolMode(mode, options) {
    mode = canvasToolMode(mode);
    if (!mode) return false;
    const previous = canvasToolMode(state.mode);
    if (mode === "select") {
      // An explicit Lasso choice ends object placement before accepting ink
      // input. Internal setCanvasMode calls keep the placement lifecycle intact.
      if (state.pending) acceptPending({ restoreMode:false });
      if (state.pendingWidget) acceptPendingWidget({ restoreMode:false });
      if (state.pending || state.pendingWidget) return false;
      state.aiDraftReturnMode = null;
      state.imageHandReturnMode = null;
      if (state.widgetEdit) acceptWidgetEdit();
      if (state.imageEdit) acceptImageEdit({ restoreMode:false });
      if (state.animationEdit) acceptAnimationEdit();
      hideHandObjectToolbar({ all:true, animate:false });
    }
    setCanvasMode(mode, options);
    if (state.mode !== mode) return false;
    if (previous && previous !== mode) state.previousToolMode = previous;
    return true;
  }
  function performCanvasPencilAction(action) {
    if (state.viewMode || state.drawing || state.areaEraseGesture || state.selectionGesture) return false;
    const current = canvasToolMode(state.mode) || "pen",
      previous = canvasToolMode(state.previousToolMode);
    if (action === "switch-previous") {
      if (!previous || previous === current) return false;
      return selectCanvasToolMode(previous, { showHint:true });
    }
    if (action !== "switch-eraser") return false;
    const currentIsEraser = ["eraser", "area-eraser"].includes(current),
      previousNonEraser = previous && !["eraser", "area-eraser"].includes(previous) ? previous : "pen",
      target = currentIsEraser
        ? previousNonEraser
        : ["eraser", "area-eraser"].includes(state.eraserMode) ? state.eraserMode : "eraser";
    return selectCanvasToolMode(target, { showHint:true });
  }
  window.addEventListener("penecho:pencil-action", (event) => {
    performCanvasPencilAction(event.detail?.action);
  });
  document.querySelectorAll("[data-mode]").forEach((button) => {
    if (button === eraserToolButton) return;
    button.onclick = () => selectCanvasToolMode(button.dataset.mode, { showHint:true });
  });
  eraserToolButton?.addEventListener("contextmenu", (event) => event.preventDefault());
  eraserToolButton?.addEventListener("click", () => selectEraserMode(state.eraserMode, { keepMenuOpen:true }));
  eraserToolButton?.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    showEraserToolMenu(true);
  });
  for (const button of [eraserFreehandButton, eraserAreaButton].filter(Boolean)) {
    button.addEventListener("pointerdown", (event) => event.stopPropagation());
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      selectEraserMode(button.dataset.eraserMode, { keepMenuOpen:true });
    });
    button.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        hideEraserToolMenu({ restoreFocus:true });
        return;
      }
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      (button === eraserFreehandButton ? eraserAreaButton : eraserFreehandButton)?.focus({ preventScroll:true });
    });
  }
  document.addEventListener("pointerdown", (event) => {
    if (eraserToolMenu && !eraserToolMenu.hidden && !eraserToolControl?.contains(event.target) && !eraserToolMenu.contains(event.target)) hideEraserToolMenu();
  });
  updateEraserToolUI();
  canvasViewButton.onclick = () => setCanvasViewMode(!state.viewMode);
  canvasViewCloseButton.onclick = () => setCanvasViewMode(false);
  canvasViewDownloadButton.onclick = exportCanvasPng;
  [selectionTypesetButton, selectionDeleteButton, selectionCancelButton].filter(Boolean).forEach((button) => {
    button.addEventListener("pointerdown", (event) => event.stopPropagation());
    button.addEventListener("click", (event) => event.stopPropagation());
  });
  function bindHandToolbarSurface(element, kind, currentObject) {
    const currentKey = () => {
      const object = currentObject();
      return object ? handToolbarKey(kind, object.id) : "";
    };
    element.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch") return;
      const key = currentKey();
      if (key) setHandToolbarHold(key, `${kind}-toolbar-hover:${event.pointerId}`, true);
    });
    element.addEventListener("pointerleave", (event) => {
      const key = currentKey();
      if (key) setHandToolbarHold(key, `${kind}-toolbar-hover:${event.pointerId}`, false);
    });
    element.addEventListener("pointerdown", (event) => {
      const key = currentKey();
      if (key) beginHandToolbarOperation(event.pointerId, key);
    });
    element.addEventListener("pointerup", (event) => finishHandToolbarOperation(event.pointerId));
    element.addEventListener("pointercancel", (event) => finishHandToolbarOperation(event.pointerId));
    element.addEventListener("focusin", () => {
      const key = currentKey();
      if (key) setHandToolbarHold(key, `${kind}-toolbar-focus`, true);
    });
    element.addEventListener("focusout", (event) => {
      if (event.relatedTarget && element.contains(event.relatedTarget)) return;
      const key = currentKey();
      if (key) setHandToolbarHold(key, `${kind}-toolbar-focus`, false);
    });
  }
  imagePickerButton.addEventListener("click", () => {
    if (state.imageImporting) return;
    if (selectionAIBusy()) {
      setStatusKey(selectionAIStatusKey());
      return;
    }
    if (state.images.length >= MAX_VISIBLE_IMAGES) {
      setStatusKey("imageLimitReached");
      return;
    }
    imagePickerInput.value = "";
    imagePickerInput.click();
  });
  imagePickerInput.addEventListener("change", () => {
    const file = imagePickerInput.files?.[0];
    if (file) void addImageFile(file);
    else imagePickerInput.value = "";
  });
  function clipboardTextEditorPoint() {
    const metrics = canvasViewportMetrics(),
      scale = Math.max(0.03, state.scale),
      width = Math.min(TEXT_EDITOR_DEFAULT_WIDTH, Math.max(TEXT_EDITOR_MIN_WIDTH, metrics.width - 24)),
      height = Math.min(TEXT_EDITOR_DEFAULT_HEIGHT, Math.max(TEXT_EDITOR_MIN_HEIGHT, metrics.height - 24)),
      center = { x:(metrics.width / 2 - state.panX) / scale, y:(metrics.height / 2 - state.panY) / scale };
    return {
      x:Math.max(0, Math.min(SIZE - width / scale, center.x - width / scale / 2)),
      y:Math.max(0, Math.min(SIZE - height / scale, center.y - height / scale / 2)),
    };
  }
