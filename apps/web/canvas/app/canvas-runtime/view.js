// Panning, zooming and fitting.
  function requestCanvasNavigationPreview(previousPanX, previousPanY, previousScale = state.scale) {
    canvasTextQualityGeneration++;
    if (!view.classList.contains("canvas-navigation-previewing")) {
      canvasNavigationPreviewPanX = previousPanX;
      canvasNavigationPreviewPanY = previousPanY;
      canvasNavigationPreviewScale = previousScale;
      const { width, height } = canvasViewportMetrics();
      canvasNavigationPreviewViewportWidth = width;
      canvasNavigationPreviewViewportHeight = height;
      canvasNavigationPreviewRebaseX = Math.max(CANVAS_NAVIGATION_REBASE_MIN_PX, width * CANVAS_NAVIGATION_REBASE_VIEWPORT_RATIO);
      canvasNavigationPreviewRebaseY = Math.max(CANVAS_NAVIGATION_REBASE_MIN_PX, height * CANVAS_NAVIGATION_REBASE_VIEWPORT_RATIO);
      view.classList.add("canvas-navigation-previewing");
    }
    if (canvasNavigationPreviewSettleTimer) clearTimeout(canvasNavigationPreviewSettleTimer);
    canvasNavigationPreviewSettleTimer = setTimeout(finishCanvasNavigationPreview, CANVAS_NAVIGATION_SETTLE_MS);
    if (!state.renderQueued && !canvasNavigationPreviewFrame) canvasNavigationPreviewFrame = requestAnimationFrame(canvasNavigationPreviewStep);
  }
  function requestInteractionLayerRender() {
    if (state.interactionRenderQueued) return;
    state.interactionRenderQueued = true;
    requestAnimationFrame(() => {
      state.interactionRenderQueued = false;
      renderInteractionLayer();
    });
  }
  window.addEventListener("penecho:live-share-status-changed", requestInteractionLayerRender);
  function forTiles(x, y, w, h, fn, create = true) {
    if (w <= 0 || h <= 0) return;
    const x0 = Math.max(0, Math.floor(x / TILE)),
      y0 = Math.max(0, Math.floor(y / TILE)),
      x1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.ceil((x + w) / TILE) - 1),
      y1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.ceil((y + h) / TILE) - 1);
    if (x1 < x0 || y1 < y0) return;
    for (let ty = y0; ty <= y1; ty++)
      for (let tx = x0; tx <= x1; tx++) {
        const c = tile(tx, ty, create);
        if (c) fn(c, tx, ty);
      }
  }
  let liveInkWarmupFrame = 0;
  let liveInkNeedsWarmup = true;
  function warmLiveInkLayer() {
    if (!liveInkLayer.width || !liveInkLayer.height) return false;
    liveInkCtx.save();
    liveInkCtx.setTransform(1, 0, 0, 1, 0, 0);
    liveInkCtx.globalCompositeOperation = "source-over";
    liveInkCtx.fillStyle = "rgba(0,0,0,0.004)";
    liveInkCtx.fillRect(0, 0, 1, 1);
    liveInkCtx.clearRect(0, 0, 1, 1);
    liveInkCtx.restore();
    liveInkNeedsWarmup = false;
    return true;
  }
  function scheduleLiveInkLayerWarmup() {
    if (!liveInkNeedsWarmup || liveInkWarmupFrame) return;
    liveInkWarmupFrame = requestAnimationFrame(() => {
      liveInkWarmupFrame = requestAnimationFrame(() => {
        liveInkWarmupFrame = 0;
        if (!state.drawing) warmLiveInkLayer();
      });
    });
  }
  function fit() {
    invalidateCanvasViewportMetrics();
    const metrics = canvasViewportMetrics(),
      r = { width:metrics.width, height:metrics.height },
      d = devicePixelRatio || 1,
      width = Math.round(r.width * d),
      height = Math.round(r.height * d),
      resizeLayer = (layer) => {
        if (layer.width === width && layer.height === height) return false;
        layer.width = width;
        layer.height = height;
        return true;
      };
    resizeLayer(screen);
    resizeLayer(animationLayer);
    resizeLayer(placedContentLayer);
    resizeLayer(inkLayer);
    const liveInkResized = resizeLayer(liveInkLayer);
    if (liveInkResized) liveInkNeedsWarmup = true;
    resizeLayer(interactionLayer);
    state.animationFullRedraw = true;
    const viewerWidget = viewerAutoFitWidgetId && state.widgets.find((widget) => widget.id === viewerAutoFitWidgetId),
      viewerBounds = viewerWidget
        ? widgetBox(viewerWidget)
        : viewerAutoFitCanvas
          ? unionLocalBounds(
              unionLocalBounds(
                unionLocalBounds(
                  unionLocalBounds(visibleInkBounds({ x:0, y:0, w:SIZE, h:SIZE }), imageBounds()),
                  textBoxBounds(),
                ),
                animationBounds(),
              ),
              widgetBounds(),
            )
          : null;
    if (viewerBounds && r.width > 0 && r.height > 0) {
      // A public Craft is the page's primary content, so frame either its one
      // Widget or the complete Canvas bounds against the actual viewport
      // instead of preserving the infinite Canvas' publishing-time zoom. The
      // top inset keeps it clear of the read-only action bar; every
      // ResizeObserver pass recomputes the frame for phones, tablets and
      // resized desktop windows without changing the content's aspect ratio.
      const viewerBar = pageLayoutRect(document.querySelector(".viewer-topbar")),
        viewRect = pageLayoutRect(view),
        sideInset = Math.max(12, Math.min(40, r.width * .035)),
        topInset = Math.max(64, Math.min(r.height * .4, viewerBar && viewRect ? viewerBar.bottom - viewRect.top + 12 : r.height * .09)),
        bottomInset = Math.max(12, Math.min(32, r.height * .035)),
        availableWidth = Math.max(1, r.width - sideInset * 2),
        availableHeight = Math.max(1, r.height - topInset - bottomInset),
        nextScale = Math.max(.03, Math.min(2, availableWidth / Math.max(1, viewerBounds.w), availableHeight / Math.max(1, viewerBounds.h)));
      state.scale = nextScale;
      state.panX = sideInset + (availableWidth - viewerBounds.w * nextScale) / 2 - viewerBounds.x * nextScale;
      state.panY = topInset + (availableHeight - viewerBounds.h * nextScale) / 2 - viewerBounds.y * nextScale;
      state.viewInitialized = true;
    } else if (!state.viewInitialized && r.width > 0 && r.height > 0) {
      state.scale = INITIAL_CANVAS_SCALE;
      state.panX = (r.width - SIZE * state.scale) / 2;
      state.panY = (r.height - SIZE * state.scale) / 2;
      state.viewInitialized = true;
    }
    if (!viewerBounds && r.width > 0 && r.height > 0) syncCompanionDiagramViewport(r);
    if (liveInkResized && state.drawing) renderLiveInkDrawing(state.drawing);
    else scheduleLiveInkLayerWarmup();
    updateCoordinates();
    requestRender();
  }
  window.addEventListener("penecho:companion-view", () => fit());
  function fitViewerCanvas() {
    if (window.PENECHO_CONFIG?.runtime !== "viewer") return false;
    viewerAutoFitWidgetId = null;
    viewerAutoFitCanvas = true;
    fit();
    return true;
  }
