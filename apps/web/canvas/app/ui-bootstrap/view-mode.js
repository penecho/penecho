// Looking without changing anything.
  function setCanvasViewMode(enabled) {
    enabled = Boolean(enabled);
    if (state.viewMode === enabled) return;
    finishDrawing("pen");
    setWidgetInteraction(null);
    setSpacePan(false);
    state.viewTool = "hand";
    state.widgetActivationTap = null;
    state.widgetTouchLastTap = null;
    state.touchPenStart = null;
    state.viewMode = enabled;
    if (enabled) projectLinesPanelShow(false);
    state.pointers.clear();
    state.canvasAgentNavigationPointerIds.clear();
    state.touches.clear();
    state.touchGesture = null;
    state.panGesture = null;
    state.textTap = null;
    state.fillTap = null;
    state.pointerPreview = null;
    cancelAreaEraseGesture();
    hideEraserToolMenu();
    document.body.classList.toggle("canvas-view-mode", enabled);
    view.classList.toggle("view-mode", enabled);
    window.PenEchoStudioNavigator?.syncCanvasView?.(enabled);
    canvasViewButton.setAttribute("aria-pressed", String(enabled));
    canvasViewActions.hidden = !enabled;
    const inactiveSurfaces = view.querySelectorAll([
      ".canvas-navigation-lock",
      ".object-chrome-layer",
      ".animation-controls",
      ".selection-overlay-layer",
      ".text-editor-layer",
      ".ai-embodiment",
    ].join(","));
    if (enabled) {
      for (const element of inactiveSurfaces) {
        if (element.inert) continue;
        element.inert = true;
        element.dataset.canvasViewInert = "true";
      }
    } else {
      for (const element of view.querySelectorAll('[data-canvas-view-inert="true"]')) {
        element.inert = false;
        delete element.dataset.canvasViewInert;
      }
    }
    if (enabled) {
      state.viewModeNavigationLocked = state.navigationLocked;
      if (state.navigationLocked) setCanvasNavigationLocked(false);
      document.activeElement?.blur?.();
      setCanvasCursor("grab");
      requestAnimationFrame(() => canvasViewCloseButton.focus({ preventScroll:true }));
    } else {
      if (state.viewModeNavigationLocked) setCanvasNavigationLocked(true);
      state.viewModeNavigationLocked = false;
      resetCanvasCursor();
      requestAnimationFrame(() => canvasViewButton.focus({ preventScroll:true }));
    }
    syncCanvasNavigation();
    requestInteractionLayerRender();
    requestAnimationFrame(fit);
  }
  window.addEventListener("keydown", (event) => {
    if (!state.viewMode || document.querySelector(".penecho-cloud-overlay") || canvasNavigationTextTarget(event.target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (state.interactingWidgetId) setWidgetInteraction(null);
      else setCanvasViewMode(false);
    }
  }, true);
