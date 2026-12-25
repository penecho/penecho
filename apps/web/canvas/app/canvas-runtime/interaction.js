// What shows under the pen or pointer.
  function renderInteractionLayer() {
    const d = devicePixelRatio || 1,
      metrics = canvasViewportMetrics(),
      r = { width:metrics.width, height:metrics.height },
      previewing = view.classList.contains("canvas-navigation-previewing"),
      panX = previewing ? canvasNavigationPreviewPanX : state.panX,
      panY = previewing ? canvasNavigationPreviewPanY : state.panY,
      scale = previewing ? canvasNavigationPreviewScale : state.scale;
    interactionCtx.setTransform(d, 0, 0, d, 0, 0);
    interactionCtx.clearRect(0, 0, r.width, r.height);
    interactionCtx.save();
    // CSS moves the cached layers together. An interaction-only refresh must
    // retain that cache's camera so the preview does not apply navigation twice.
    interactionCtx.translate(panX, panY);
    interactionCtx.scale(scale, scale);
    interactionCtx.beginPath();
    interactionCtx.rect(0, 0, SIZE, SIZE);
    interactionCtx.clip();
    if (state.viewMode) {
      if (state.selection) drawSelectionContent(state.selection, interactionCtx);
      if (state.pending) {
        interactionCtx.save();
        interactionCtx.globalAlpha = 1 - (state.pending.fadeProgress || 0);
        drawPending(state.pending, interactionCtx, { chrome:false });
        interactionCtx.restore();
      }
      interactionCtx.restore();
      syncWidgetInteractionStatus();
      return;
    }
    if (state.drawing?.preview) drawPreview(state.drawing.preview, interactionCtx);
    drawPointerPreview(interactionCtx);
    drawAreaEraseSelection(interactionCtx);
    drawDirtyMaskDebugBounds(interactionCtx);
    drawWidgetRefineButtonHoverOutline(interactionCtx);
    drawWidgetRefineClickPulse(interactionCtx);
    drawWidgetRefineConfirmation(interactionCtx);
    drawHandObjectToolbarOutlines(interactionCtx);
    drawSelectedAnimation(interactionCtx);
    if (state.pending) {
      interactionCtx.save();
      interactionCtx.globalAlpha = 1 - (state.pending.fadeProgress || 0);
      drawPending(state.pending, interactionCtx);
      interactionCtx.restore();
    }
    drawWidgetChrome(interactionCtx);
    drawImageChrome(interactionCtx);
    if (state.selection) drawSelection(state.selection, interactionCtx);
    interactionCtx.restore();
    positionAnimationControls();
    positionImageSelectionMaterial();
    syncObjectChrome();
    syncWidgetInteractionStatus();
    if (typeof liveCanvasPositionPresence === "function") liveCanvasPositionPresence();
  }
  function clientPoint(e) {
    const point = canvasClientPosition(e.clientX, e.clientY);
    return {
      x: (point.x - state.panX) / state.scale,
      y: (point.y - state.panY) / state.scale,
    };
  }
  function captureDrawingTransform() {
    const metrics = canvasViewportMetrics();
    return {
      left:metrics.rect.left,
      top:metrics.rect.top,
      clientScaleX:metrics.clientScaleX,
      clientScaleY:metrics.clientScaleY,
      panX:state.panX,
      panY:state.panY,
      scale:state.scale,
    };
  }
  function captureDrawingInput(event) {
    const inputTransform = captureDrawingTransform();
    return {
      inputTransform,
      point:drawingClientPoint({ inputTransform }, event),
    };
  }
  function drawingClientPoint(drawing, event) {
    const transform = drawing.inputTransform;
    return {
      x:((Number(event.clientX) - transform.left) * transform.clientScaleX - transform.panX) / transform.scale,
      y:((Number(event.clientY) - transform.top) * transform.clientScaleY - transform.panY) / transform.scale,
    };
  }
  function blockCanvasInput(duration) {
    state.textInputBlockedUntil = Math.max(state.textInputBlockedUntil, Date.now() + duration);
    resetCanvasCursor();
  }
  function unionDirtyBounds(current, next) {
    if (!current) return next ? { ...next } : null;
    if (!next) return { ...current };
    const x = Math.min(current.x, next.x),
      y = Math.min(current.y, next.y),
      right = Math.max(current.x + current.w, next.x + next.w),
      bottom = Math.max(current.y + current.h, next.y + next.h);
    return { x, y, w:right - x, h:bottom - y };
  }
  function dirtyInkDebugBounds() {
    let bounds = null;
    for (const [k, local] of state.dirtyInkBounds) {
      if (!local) continue;
      const [tx, ty] = k.split(",").map(Number);
      bounds = unionDirtyBounds(bounds, {
        x:tx * TILE + local.x / DIRTY_MASK_SCALE,
        y:ty * TILE + local.y / DIRTY_MASK_SCALE,
        w:local.w / DIRTY_MASK_SCALE,
        h:local.h / DIRTY_MASK_SCALE,
      });
    }
    return bounds;
  }
  function dirtyObjectDebugBounds(ids, items, boxForItem) {
    let bounds = null;
    for (const id of ids) {
      const item = items.find((candidate) => candidate.id === id);
      if (item) bounds = unionDirtyBounds(bounds, boxForItem(item));
    }
    return bounds;
  }
  function drawDirtyMaskDebugBounds(context) {
    if (!SHOW_DIRTY_MASK_DEBUG_BOUNDS) return;
    const boxes = [
      dirtyInkDebugBounds(),
      dirtyObjectDebugBounds(state.dirtyImageIds, state.images, imageBox),
      dirtyObjectDebugBounds(state.dirtyTextBoxIds, state.textBoxes, textBoxBox),
    ].filter(Boolean);
    if (!boxes.length) return;
    const unit = 1 / state.scale,
      margin = 3 * unit;
    context.save();
    context.strokeStyle = "rgba(107, 114, 128, 0.62)";
    context.lineWidth = unit;
    context.lineCap = "round";
    context.setLineDash([unit, 4 * unit]);
    for (const box of boxes) context.strokeRect(box.x - margin, box.y - margin, box.w + margin * 2, box.h + margin * 2);
    context.restore();
  }
  function mergeDirtyBox(box) {
    if (!box) return;
    state.dirty = unionDirtyBounds(state.dirty, box);
  }
  function dirtyMaskTile(tx, ty, create = true) {
    const k = key(tx, ty);
    if (!state.dirtyInkTiles.has(k) && create) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = Math.ceil(TILE * DIRTY_MASK_SCALE);
      canvas.getContext("2d", { willReadFrequently:true });
      state.dirtyInkTiles.set(k, canvas);
      state.dirtyInkBounds.set(k, null);
    }
    return state.dirtyInkTiles.get(k) || null;
  }
  function dirtyMaskLocalBox(tx, ty, box) {
    const left = Math.max(0, (box.x - tx * TILE) * DIRTY_MASK_SCALE),
      top = Math.max(0, (box.y - ty * TILE) * DIRTY_MASK_SCALE),
      right = Math.min(TILE * DIRTY_MASK_SCALE, (box.x + box.w - tx * TILE) * DIRTY_MASK_SCALE),
      bottom = Math.min(TILE * DIRTY_MASK_SCALE, (box.y + box.h - ty * TILE) * DIRTY_MASK_SCALE);
    return right > left && bottom > top ? { x:left, y:top, w:right - left, h:bottom - top } : null;
  }
  // Scoped work can finish after more handwriting. Keep the captured
  // mask and later marks separate so consuming its input preserves new ink,
  // including strokes drawn over the same pixels.
  const dirtyInputSnapshots = new Set();
