// A selection: moved, copied, deleted.
  function drawSelection(selection, context = ctx) {
    const ctx = context,
      unit = 1 / state.scale,
      size = 14 * unit;
    if (selection.phase === "lasso") {
      ctx.save();
      ctx.fillStyle = "#2679b81a";
      ctx.strokeStyle = "#2679b8";
      ctx.lineWidth = 1.5 * unit;
      ctx.setLineDash([7 * unit, 6 * unit]);
      traceSelectionPath(ctx, selection.points);
      ctx.fill("evenodd");
      ctx.stroke();
      ctx.restore();
      return;
    }
    drawSelectionContent(selection, ctx);
    if (selectionAIBusy(selection)) return;
    ctx.save();
    ctx.strokeStyle = selection.origin === "lasso" ? "#2679b8" : state.paint?.muted || "#6b7280";
    ctx.lineWidth = 1.8 * unit;
    // Only an explicit user lasso draws an outline; AI capture scopes stay frameless.
    if (selection.origin === "lasso") {
      ctx.setLineDash([7 * unit, 6 * unit]);
      traceSelectionPath(ctx, selectionPathFor(selection));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.lineCap = "round";
    ctx.beginPath();
    drawResizeHandle(ctx, selection.box, size);
    drawSelectionAxisHandles(ctx, selection.box, size);
    ctx.stroke();
    ctx.restore();
    if (selection.showMoveHandle) drawMoveHandle(ctx, selection.box, size, true);
    // Keep the legacy call shape available for integrations that opt into the old controls.
    if (selection.legacyActions) drawDraftActions(ctx, selection.box, size);
  }
  // Lift ink only for an editing action; simply circling content stays read-only.
  function captureInkSelection(points, regionSelection = null) {
    const box = SELECT.polygonBounds(points, SIZE);
    if (!box || points.length < 3 || SELECT.pathLength(points, state.scale) < 12 || box.w * state.scale < 4 || box.h * state.scale < 4) {
      setStatusKey("selectionTooSmall");
      return false;
    }
    const fragments = [], objects = regionSelection ? movableSelectionObjects(points) : [];
    const originalBox = { ...box };
    forTiles(
      box.x,
      box.y,
      box.w,
      box.h,
      (canvas, tx, ty) => {
        const tileBox = { x: tx * TILE, y: ty * TILE, w: TILE, h: TILE },
          part = intersection(tileBox, box);
        if (!part) return;
        const clipped = offscreen(part.w, part.h, true),
          clippedContext = clipped.getContext("2d", { willReadFrequently: true });
        clippedContext.save();
        traceSelectionPath(clippedContext, points, part.x, part.y);
        clippedContext.clip("evenodd");
        clippedContext.drawImage(canvas, part.x - tileBox.x, part.y - tileBox.y, part.w, part.h, 0, 0, part.w, part.h);
        clippedContext.restore();
        const ink = inkBox(clipped);
        if (!ink) return;
        const image = offscreen(ink.w, ink.h);
        image.getContext("2d").drawImage(clipped, ink.x, ink.y, ink.w, ink.h, 0, 0, ink.w, ink.h);
        const fragment = { image, x: part.x + ink.x, y: part.y + ink.y, w: ink.w, h: ink.h };
        fragments.push(fragment);
      },
      false,
    );
    if (!fragments.length && !objects.length) {
      if (regionSelection) return false;
      state.selection = null;
      setStatusKey("selectionEmpty");
      render();
      return false;
    }
    invalidateSharpOverlays(box);
    save();
    // Lifting moves existing content. Pending input elsewhere is unrelated;
    // the lifted ink's own dirty mask moves or is dropped with the selection.
    supersedeActiveAI("ink-selection");
    // The tile loop below writes historyBefore directly; own the dirty
    // before-state first so an abandoned transaction cannot supply it.
    if (typeof recordDirtyHistoryBefore === "function") recordDirtyHistoryBefore();
    state.userRevision++;
    const objectHistoryFields = [];
    for (const kind of new Set(objects.map(object => object.kind))) {
      if (kind === "images") { recordImagesBefore(); objectHistoryFields.push("imageHistoryBefore"); }
      else if (kind === "textBoxes") { recordTextBoxesBefore(); objectHistoryFields.push("textBoxHistoryBefore"); }
      else { recordAnimationsBefore(); objectHistoryFields.push("animationHistoryBefore"); }
    }
    const beforeTiles = new Map();
    forTiles(
      box.x,
      box.y,
      box.w,
      box.h,
      (canvas, tx, ty) => {
        const tileKey = key(tx, ty),
          before = cloneCanvas(canvas);
        beforeTiles.set(tileKey, before);
        state.historyBefore.set(tileKey, before);
      },
      false,
    );
    forTiles(
      box.x,
      box.y,
      box.w,
      box.h,
      (canvas, tx, ty) => {
        recordBefore(tx, ty);
        const tileContext = canvas.getContext("2d");
        tileContext.save();
        tileContext.globalCompositeOperation = "destination-out";
        tileContext.fillStyle = "#000";
        traceSelectionPath(tileContext, points, tx * TILE, ty * TILE);
        tileContext.fill("evenodd");
        tileContext.restore();
        const liftedKey = key(tx, ty);
        state.inkBounds.delete(liftedKey);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(liftedKey);
      },
      false,
    );
    const captured = {
      phase: "active",
      originalPath: points.map((point) => ({ ...point })),
      path: points.map((point) => ({ ...point })),
      originalBox,
      box: { ...originalBox },
      fragments,
      objects,
      objectHistoryFields,
      regionOnly: false,
      contentBox: selectionContentBounds({ fragments, objects, originalBox, box: originalBox }),
      beforeTiles,
      color: null,
    };
    state.selection = regionSelection ? Object.assign(regionSelection, captured) : captured;
    if (!regionSelection) state.selectionGesture = null;
    setStatusKey("selectionReady");
    render();
    return true;
  }
  function captureSelection(points) {
    const box = SELECT.polygonBounds(points, SIZE);
    if (!box || points.length < 3 || SELECT.pathLength(points, state.scale) < 12 || box.w * state.scale < 4 || box.h * state.scale < 4) {
      setStatusKey("selectionTooSmall");
      return false;
    }
    // Keep a live screenshot until the user actually transforms movable content.
    const originalBox = { ...box };
    state.selection = {
      phase: "active",
      origin: "lasso",
      originalPath: points.map((point) => ({ ...point })),
      path: points.map((point) => ({ ...point })),
      originalBox,
      box: { ...originalBox },
      regionOnly: true,
      fragments: [],
      contentBox: { ...originalBox },
      beforeTiles: new Map(),
      color: null,
    };
    state.selectionGesture = null;
    setStatusKey("selectionReady");
    render();
    return true;
  }
  function restoreSelectionSource(selection) {
    for (const [tileKey, before] of selection.beforeTiles) {
      if (before) tiles.set(tileKey, cloneCanvas(before));
      else tiles.delete(tileKey);
      state.inkBounds.delete(tileKey);
      if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(tileKey);
    }
    if (selection.beforeTiles.size) state.historyBefore.clear();
    for (const object of selection.objects || []) {
      Object.assign(object.item, object.box);
      if (object.kind === "textBoxes") Object.assign(object.item, { maxWidth:object.maxWidth, fontSize:object.fontSize });
    }
    for (const field of selection.objectHistoryFields || []) state[field] = null;
    if (selection.objects?.some(object => object.kind === "animations")) requestAnimationLayerRender();
  }
  function cancelSelection(silent = false) {
    const selection = state.selection;
    if (!selection) return false;
    const pending = state.pending,
      selectionRequest = state.activeAI?.selection === selection,
      pendingSelection = pending?.selection === selection || (pending?.isolatedSelection && selectionRequest);
    if (pendingSelection) rejectPending();
    if (selectionAIBusy(selection) || selectionRequest) supersedeActiveAI("selection-cancelled");
    if (selection.phase === "active" && !selection.acceptedDraft) restoreSelectionSource(selection);
    state.selection = null;
    state.selectionGesture = null;
    resetCanvasCursor();
    render();
    if (!silent) setStatusKey("selectionCancelled");
    return true;
  }
  // Lifted ink keeps its own pending-input state. Take only the dirty mask
  // under the lasso; a moved selection carries it to the new box.
  function takeSelectionDirtyInk(selection, keep) {
    const from = selection.originalBox, path = selection.originalPath,
      taken = keep ? offscreen(Math.max(1, Math.ceil(from.w * DIRTY_MASK_SCALE)), Math.max(1, Math.ceil(from.h * DIRTY_MASK_SCALE))) : null;
    for (const [tileKey, canvas] of state.dirtyInkTiles) {
      const [tx, ty] = tileKey.split(",").map(Number);
      if (!intersection({ x:tx * TILE, y:ty * TILE, w:TILE, h:TILE }, from)) continue;
      if (taken) {
        const context = taken.getContext("2d");
        context.save();
        context.scale(DIRTY_MASK_SCALE, DIRTY_MASK_SCALE);
        traceSelectionPath(context, path, from.x, from.y);
        context.clip("evenodd");
        context.drawImage(canvas, tx * TILE - from.x, ty * TILE - from.y, TILE, TILE);
        context.restore();
      }
      if (typeof invalidateDirtyHistoryMask === "function") invalidateDirtyHistoryMask(canvas);
      const context = canvas.getContext("2d", { willReadFrequently:true });
      context.save();
      context.globalCompositeOperation = "destination-out";
      context.scale(DIRTY_MASK_SCALE, DIRTY_MASK_SCALE);
      traceSelectionPath(context, path, tx * TILE, ty * TILE);
      context.fill("evenodd");
      context.restore();
      state.dirtyInkBounds.delete(tileKey);
    }
    return taken;
  }
  function moveSelectionDirtyInk(selection) {
    const from = selection.originalBox, to = selection.box, path = selection.originalPath;
    if (!selection.fragments.length || !path?.length || sameBox(from, to)) return;
    const taken = takeSelectionDirtyInk(selection, true);
    if (dirtyMaskAlphaBounds(taken)) {
      const x0 = Math.max(0, Math.floor(to.x / TILE)), y0 = Math.max(0, Math.floor(to.y / TILE)),
        x1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.floor((to.x + to.w) / TILE)),
        y1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.floor((to.y + to.h) / TILE));
      for (let ty = y0; ty <= y1; ty++)
        for (let tx = x0; tx <= x1; tx++) {
          const canvas = dirtyMaskTile(tx, ty);
          if (typeof invalidateDirtyHistoryMask === "function") invalidateDirtyHistoryMask(canvas);
          canvas.getContext("2d", { willReadFrequently:true }).drawImage(taken, 0, 0, from.w * DIRTY_MASK_SCALE, from.h * DIRTY_MASK_SCALE,
            (to.x - tx * TILE) * DIRTY_MASK_SCALE, (to.y - ty * TILE) * DIRTY_MASK_SCALE, to.w * DIRTY_MASK_SCALE, to.h * DIRTY_MASK_SCALE);
          state.dirtyInkBounds.delete(key(tx, ty));
        }
    }
    const sx = to.w / from.w, sy = to.h / from.h;
    state.hotspotTrail = state.hotspotTrail.map(point => SELECT.pointInPolygon(point, path)
      ? { ...point, x:to.x + (point.x - from.x) * sx, y:to.y + (point.y - from.y) * sy } : point);
    recomputeDirtyBounds();
  }
  function dropSelectionDirtyInk(selection) {
    const path = selection.originalPath;
    if (selection.fragments.length && path?.length) {
      takeSelectionDirtyInk(selection, false);
      state.hotspotTrail = state.hotspotTrail.filter(point => !SELECT.pointInPolygon(point, path));
    }
    recomputeDirtyBounds();
  }
  function commitSelection() {
    const selection = state.selection;
    if (!selection) return false;
    if (selectionAIBusy(selection)) return false;
    if (selection.phase !== "active") {
      state.selection = null;
      state.selectionGesture = null;
      render();
      return false;
    }
    if ((!selection.fragments.length && !selection.objects?.length) || !selectionHasChanges(selection)) {
      cancelSelection(true);
      setStatusKey("selectionCommitted");
      return false;
    }
    state.selection = null;
    state.selectionGesture = null;
    for (const fragment of selection.fragments) {
      const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
      blitSized(fragment.renderImage || fragment.image, target.x, target.y, target.w, target.h);
    }
    moveSelectionDirtyInk(selection);
    invalidateSelectionInkTracking(selection);
    state.userRevision++;
    saveUserCanvasChange();
    resetCanvasCursor();
    render();
    setStatusKey("selectionCommitted");
    return true;
  }
  function applySelectionColor(color) {
    const selection = state.selection;
    if (!selection || selection.phase !== "active" || !selection.fragments.length || selection.color === color) return false;
    selection.color = color;
    for (const fragment of selection.fragments) fragment.renderImage = recolorSelectionImage(fragment.image, color);
    render();
    setStatusKey("selectionRecolored");
    return true;
  }
  function updateSelectionToolbar() {
    // Keep legacy action hooks for integrations, but the Assist bar is the
    // only visible selection surface, including progress and cancellation.
    if (selectionOverlayLayer) {
      selectionOverlayLayer.hidden = true;
      selectionOverlayLayer.setAttribute("aria-hidden", "true");
    }
    if (selectionToolbar) selectionToolbar.hidden = true;
    if (typeof syncSelectionSuggestions === "function") syncSelectionSuggestions();
  }
  function releaseSelectionAITransformLock(run = state.activeAI) {
    const selection = run?.isolatedSelection ? run.selection : null,
      token = run?.selectionRequestToken;
    if (!selection || !token || selection.aiRequest?.token !== token || state.selection !== selection) return;
    selection.aiRequest = null;
    if (state.pending?.selection === selection || state.pendingWidget) {
      // A visible AI result ends its source selection. Return lifted ink to
      // the document without cancelling the request or its result controls.
      state.selection = null;
      state.selectionGesture = null;
      if (selectionHasChanges(selection)) {
        for (const fragment of selection.fragments) {
          const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
          blitSized(fragment.renderImage || fragment.image, target.x, target.y, target.w, target.h);
        }
        invalidateSelectionInkTracking(selection);
        state.userRevision++;
        saveUserCanvasChange();
      } else restoreSelectionSource(selection);
      resetCanvasCursor();
    }
    updateSelectionToolbar();
  }
  function preservePendingAfterSelectionDelete(selection, pending = state.pending, selectionRequest = false) {
    if (!pending || (pending.selection !== selection && !(pending.isolatedSelection && selectionRequest))) return;
    pending.revision = state.userRevision;
    pending.latestUserRevision = state.userRevision;
  }
  function deleteSelection() {
    const selection = state.selection;
    if (!selection || selection.phase !== "active") return false;
    if (!selection.fragments.length && !selection.objects?.length) return cancelSelection();
    const pending = state.pending,
      selectionRequest = state.activeAI?.selection === selection || pending?.selection === selection;
    supersedeActiveAI("selection-deleted");
    for (const object of selection.objects || []) {
      state[object.kind] = state[object.kind].filter(item => item !== object.item);
      if (object.kind === "images") state.dirtyImageIds.delete(object.item.id);
      if (object.kind === "textBoxes") state.dirtyTextBoxIds.delete(object.item.id);
    }
    state.selection = null;
    state.selectionGesture = null;
    dropSelectionDirtyInk(selection);
    invalidateSelectionInkTracking(selection);
    state.userRevision++;
    preservePendingAfterSelectionDelete(selection, pending, selectionRequest);
    saveUserCanvasChange();
    resetCanvasCursor();
    render();
    setStatusKey("selectionDeleted");
    return true;
  }
  function buildSelectionTypesetRequest(selection) {
    const packed = buildSelectionImage(selection);
    if (!packed) {
      setStatusKey("selectionEmpty");
      return null;
    }
    return packed;
  }
  function normalizeSelectionForAI(options = null) {
    const selection = state.selection;
    if (!selection || selection.phase !== "active") return false;
    const packed = buildSelectionTypesetRequest(selection);
    if (!packed) return false;
    return requestSelectionAI("normalize", selection, packed, options);
  }
  function selectionHit(selection, event) {
    const point = clientPoint(event),
      size = 14 / state.scale;
    const includeLegacyActions = Boolean(selection.legacyActions);
    return selection.path?.length >= 3
      ? SELECT.hitTestPath(selection.path, selection.box, point, size, includeLegacyActions)
      : SELECT.hitTest(selection.box, point, size, includeLegacyActions);
  }
  function beginSelectionLasso(event, point) {
    state.selection = { phase: "lasso", points: [SELECT.clipPoint(point, SIZE)], box: null };
    state.selectionGesture = { id: event.pointerId, hit: "lasso" };
    resetCanvasCursor();
    requestRender();
  }
  function beginSelectionTransform(event, hit) {
    if (selectionAIBusy()) return false;
    const point = clientPoint(event);
    state.selectionGesture = {
      id: event.pointerId,
      hit,
      startPoint: point,
      startBox: { ...state.selection.box },
    };
    setCanvasCursor(hit === "resize" ? "nwse-resize" : hit === "width" ? "ew-resize" : hit === "height" ? "ns-resize" : "grabbing");
  }
  function addLassoPoint(selection, point, minimumDistance) {
    if (!SELECT.shouldAddPoint(selection.points, point, minimumDistance)) return false;
    if (selection.points.length >= MAX_LASSO_POINTS) selection.points = selection.points.filter((_, index) => index % 2 === 0);
    selection.points.push(point);
    return true;
  }
  function updateSelectionGesture(event) {
    const gesture = state.selectionGesture,
      selection = state.selection;
    if (!gesture || !selection || gesture.id !== event.pointerId || selectionAIBusy(selection)) return false;
    const point = clientPoint(event);
    if (gesture.hit === "lasso") {
      const samples = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [],
        events = samples.length ? samples : [event],
        minimumDistance = 0.75 / Math.max(0.03, state.scale);
      for (const sample of events) addLassoPoint(selection, SELECT.clipPoint(clientPoint(sample), SIZE), minimumDistance);
      selection.box = SELECT.polygonBounds(selection.points, SIZE);
    } else {
      const box = gesture.hit === "move" ? SELECT.moveBox(gesture.startBox, point.x - gesture.startPoint.x, point.y - gesture.startPoint.y, SIZE)
        : gesture.hit === "resize" ? SELECT.resizeBox(gesture.startBox, point, 24 / state.scale, SIZE)
        : SELECT.resizeBoxAxis(gesture.startBox, point, gesture.hit, 24 / state.scale, SIZE);
      if (selection.regionOnly && !gesture.liftAttempted && !sameBox(box, selection.box)) {
        gesture.liftAttempted = true;
        captureInkSelection(selectionPathFor(selection), selection);
      }
      selection.box = box;
      updateSelectionObjects(selection);
    }
    if (selection.phase === "active") selection.path = selectionPathFor(selection);
    requestRender();
    return true;
  }
  function finishSelectionGesture(event) {
    const gesture = state.selectionGesture,
      selection = state.selection;
    if (!gesture || gesture.id !== event.pointerId) return false;
    state.selectionGesture = null;
    resetCanvasCursor();
    if (gesture.hit === "lasso") {
      if (selection && event.type !== "pointercancel") {
        const point = SELECT.clipPoint(clientPoint(event), SIZE);
        addLassoPoint(selection, point, 0.5 / state.scale);
      }
      const points = selection?.points || [];
      state.selection = null;
      if (event.type !== "pointercancel") captureSelection(points);
      else requestRender();
      return true;
    }
    if (selection) {
      if (event.type === "pointercancel") {
        selection.box = { ...gesture.startBox };
        updateSelectionObjects(selection);
      }
      selection.path = selectionPathFor(selection);
      selection.changed = selectionHasChanges(selection);
    }
    requestRender();
    return true;
  }
  function handleSelectionPointerDown(event, point) {
    const selection = state.selection;
    if (selection?.phase === "active") {
      if (selectionAIBusy(selection)) return true;
      const hit = selectionHit(selection, event);
      if (hit === "cancel") {
        cancelSelection();
        return true;
      }
      if (hit === "accept") {
        commitSelection();
        return true;
      }
      if (hit) {
        beginSelectionTransform(event, hit);
        return true;
      }
      commitSelection();
    } else if (selection) cancelSelection(true);
    beginSelectionLasso(event, point);
    return true;
  }
