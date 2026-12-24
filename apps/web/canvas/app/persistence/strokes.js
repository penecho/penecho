// Drawing and rubbing out ink.
  function lineIntersectsRect(a, b, rect) {
    let t0 = 0,
      t1 = 1;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      tests = [
        [-dx, a.x - rect.x],
        [dx, rect.x + rect.w - a.x],
        [-dy, a.y - rect.y],
        [dy, rect.y + rect.h - a.y],
      ];
    for (const [p, q] of tests) {
      if (!p) {
        if (q < 0) return false;
        continue;
      }
      const ratio = q / p;
      if (p < 0) t0 = Math.max(t0, ratio);
      else t1 = Math.min(t1, ratio);
      if (t0 > t1) return false;
    }
    return true;
  }
  function stroke(a, b, erase = false, size = state.pen, userChange = false, color = state.inkColor) {
    if (!valid(a) || !valid(b)) return;
    const pad = size / 2 + 2,
      x = Math.min(a.x, b.x) - pad,
      y = Math.min(a.y, b.y) - pad,
      w = Math.abs(a.x - b.x) + pad * 2,
      h = Math.abs(a.y - b.y) + pad * 2,
      changedBox = { x, y, w, h };
    invalidateSharpOverlays(changedBox);
    const x0 = Math.max(0, Math.floor(x / TILE)),
      y0 = Math.max(0, Math.floor(y / TILE)),
      x1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.floor((x + w) / TILE)),
      y1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.floor((y + h) / TILE));
    for (let ty = y0; ty <= y1; ty++)
      for (let tx = x0; tx <= x1; tx++) {
        const expanded = { x: tx * TILE - pad, y: ty * TILE - pad, w: TILE + pad * 2, h: TILE + pad * 2 };
        if (!lineIntersectsRect(a, b, expanded)) continue;
        const existing = tile(tx, ty, false);
        if (erase && !existing) continue;
        recordBefore(tx, ty);
        const c = existing || tile(tx, ty),
          q = c.getContext("2d");
        q.save();
        q.globalCompositeOperation = erase ? "destination-out" : "source-over";
        q.strokeStyle = color;
        q.lineWidth = size;
        q.lineCap = q.lineJoin = "round";
        q.beginPath();
        q.moveTo(a.x - tx * TILE, a.y - ty * TILE);
        q.lineTo(b.x - tx * TILE, b.y - ty * TILE);
        q.stroke();
        q.restore();
        if (userChange) trackDirtyStrokeSegment(tx, ty, a, b, erase, size, changedBox);
        const k = key(tx, ty);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(k);
        if (erase) state.inkBounds.delete(k);
        else {
          const local = {
            x: Math.max(0, Math.min(a.x, b.x) - tx * TILE - pad),
            y: Math.max(0, Math.min(a.y, b.y) - ty * TILE - pad),
            w: Math.min(TILE, Math.max(a.x, b.x) - tx * TILE + pad) - Math.max(0, Math.min(a.x, b.x) - tx * TILE - pad),
            h: Math.min(TILE, Math.max(a.y, b.y) - ty * TILE + pad) - Math.max(0, Math.min(a.y, b.y) - ty * TILE - pad),
          };
          if (!existing) state.inkBounds.set(k, local);
          else extendInkBounds(k, local);
        }
      }
    if (userChange && !erase) {
      mergeDirty(a.x, a.y, pad);
      mergeDirty(b.x, b.y, pad);
    }
  }
  function strokeQuad(a, cp, b, erase = false, size = state.pen, userChange = false, color = state.inkColor) {
    if (!valid(a) || !valid(cp) || !valid(b)) return;
    const pad = size / 2 + 2,
      minX = Math.min(a.x, cp.x, b.x),
      minY = Math.min(a.y, cp.y, b.y),
      maxX = Math.max(a.x, cp.x, b.x),
      maxY = Math.max(a.y, cp.y, b.y),
      x = minX - pad,
      y = minY - pad,
      w = maxX - minX + pad * 2,
      h = maxY - minY + pad * 2,
      changedBox = { x, y, w, h };
    invalidateSharpOverlays(changedBox);
    const x0 = Math.max(0, Math.floor(x / TILE)),
      y0 = Math.max(0, Math.floor(y / TILE)),
      x1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.floor((x + w) / TILE)),
      y1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.floor((y + h) / TILE));
    for (let ty = y0; ty <= y1; ty++)
      for (let tx = x0; tx <= x1; tx++) {
        const expanded = { x: tx * TILE - pad, y: ty * TILE - pad, w: TILE + pad * 2, h: TILE + pad * 2 };
        if (!lineIntersectsRect(a, cp, expanded) && !lineIntersectsRect(cp, b, expanded) && !lineIntersectsRect(a, b, expanded)) continue;
        const existing = tile(tx, ty, false);
        if (erase && !existing) continue;
        recordBefore(tx, ty);
        const c = existing || tile(tx, ty),
          q = c.getContext("2d");
        q.save();
        q.globalCompositeOperation = erase ? "destination-out" : "source-over";
        q.strokeStyle = color;
        q.lineWidth = size;
        q.lineCap = q.lineJoin = "round";
        q.beginPath();
        q.moveTo(a.x - tx * TILE, a.y - ty * TILE);
        q.quadraticCurveTo(cp.x - tx * TILE, cp.y - ty * TILE, b.x - tx * TILE, b.y - ty * TILE);
        q.stroke();
        q.restore();
        if (userChange) {
          trackDirtyStrokeSegment(tx, ty, a, cp, erase, size, changedBox);
          trackDirtyStrokeSegment(tx, ty, cp, b, erase, size, changedBox);
        }
        const k = key(tx, ty);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(k);
        if (erase) state.inkBounds.delete(k);
        else {
          const local = {
            x: Math.max(0, minX - tx * TILE - pad),
            y: Math.max(0, minY - ty * TILE - pad),
            w: Math.min(TILE, maxX - tx * TILE + pad) - Math.max(0, minX - tx * TILE - pad),
            h: Math.min(TILE, maxY - ty * TILE + pad) - Math.max(0, minY - ty * TILE - pad),
          };
          if (!existing) state.inkBounds.set(k, local);
          else extendInkBounds(k, local);
        }
      }
    if (userChange && !erase) {
      mergeDirty(a.x, a.y, pad);
      mergeDirty(cp.x, cp.y, pad);
      mergeDirty(b.x, b.y, pad);
    }
  }
  function dot(p, erase = false, size = state.pen, userChange = false, color = state.inkColor) {
    stroke(p, { x: p.x + 0.01, y: p.y + 0.01 }, erase, size, userChange, color);
  }
  function areaEraseBox(gesture = state.areaEraseGesture) {
    if (!gesture?.start || !gesture.current) return null;
    const x = Math.min(gesture.start.x, gesture.current.x),
      y = Math.min(gesture.start.y, gesture.current.y),
      right = Math.max(gesture.start.x, gesture.current.x),
      bottom = Math.max(gesture.start.y, gesture.current.y);
    return { x, y, w:right - x, h:bottom - y };
  }
  function beginAreaEraseGesture(event, point) {
    if (!valid(point)) return false;
    supersedeActiveAI("user-input-started");
    clearTimeout(state.timer);
    state.timer = 0;
    hideWidgetRefineHint();
    clearWidgetRefineCandidate();
    const clipped = SELECT.clipPoint(point, SIZE);
    state.areaEraseGesture = { id:event.pointerId, start:clipped, current:clipped };
    resetCanvasCursor();
    requestInteractionLayerRender();
    return true;
  }
  function updateAreaEraseGesture(event) {
    const gesture = state.areaEraseGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    gesture.current = SELECT.clipPoint(clientPoint(event), SIZE);
    requestInteractionLayerRender();
    return true;
  }
  function cancelAreaEraseGesture() {
    if (!state.areaEraseGesture) return false;
    state.areaEraseGesture = null;
    resetCanvasCursor();
    requestInteractionLayerRender();
    return true;
  }
  function clearDirtyInkRegion(box) {
    const touchedTiles = new Set();
    for (const [tileKey, canvas] of state.dirtyInkTiles) {
      const [tx, ty] = tileKey.split(",").map(Number),
        tileBox = { x:tx * TILE, y:ty * TILE, w:TILE, h:TILE },
        part = intersection(tileBox, box);
      if (!part) continue;
      if (typeof invalidateDirtyHistoryMask === "function") invalidateDirtyHistoryMask(canvas);
      canvas.getContext("2d", { willReadFrequently:true }).clearRect(
        (part.x - tileBox.x) * DIRTY_MASK_SCALE,
        (part.y - tileBox.y) * DIRTY_MASK_SCALE,
        part.w * DIRTY_MASK_SCALE,
        part.h * DIRTY_MASK_SCALE,
      );
      state.dirtyInkBounds.delete(tileKey);
      touchedTiles.add(tileKey);
    }
    return touchedTiles;
  }
  function eraseInkRegion(box) {
    if (!box || box.w <= 0 || box.h <= 0) return false;
    save();
    invalidateSharpOverlays(box);
    let changed = false;
    forTiles(
      box.x,
      box.y,
      box.w,
      box.h,
      (canvas, tx, ty) => {
        const tileKey = key(tx, ty),
          tileBox = { x:tx * TILE, y:ty * TILE, w:TILE, h:TILE },
          part = intersection(tileBox, box);
        if (!part) return;
        let bounds = state.inkBounds.get(tileKey);
        if (bounds === undefined) {
          bounds = inkBox(canvas, Math.min(TILE, SIZE - tx * TILE), Math.min(TILE, SIZE - ty * TILE));
          state.inkBounds.set(tileKey, bounds);
        }
        const localPart = { x:part.x - tileBox.x, y:part.y - tileBox.y, w:part.w, h:part.h };
        if (!bounds || !intersection(bounds, localPart)) return;
        recordBefore(tx, ty);
        canvas.getContext("2d").clearRect(localPart.x, localPart.y, localPart.w, localPart.h);
        state.inkBounds.delete(tileKey);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(tileKey);
        changed = true;
      },
      false,
    );
    const touchedTiles = clearDirtyInkRegion(box);
    if (!changed && !touchedTiles.size) {
      setStatusKey("selectionEmpty");
      requestInteractionLayerRender();
      return false;
    }
    state.userRevision++;
    if (state.pending) state.pending.latestUserRevision = state.userRevision;
    recomputeDirtyBounds();
    filterErasedDirtyHotspots(touchedTiles);
    const refineCandidate = relatchWidgetRefineCandidateFromDirty();
    saveUserCanvasChange();
    requestRender();
    if (state.dirty && state.autoEligible && !refineCandidate) schedule();
    setStatusKey(refineCandidate ? "widgetRefinePending" : state.pending?.items ? "batchDraftReady" : state.pending ? "draftReady" : "areaEraseDeleted");
    return true;
  }
  function finishAreaEraseGesture(event) {
    const gesture = state.areaEraseGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    if (event.type !== "pointercancel") gesture.current = SELECT.clipPoint(clientPoint(event), SIZE);
    const box = areaEraseBox(gesture);
    state.areaEraseGesture = null;
    resetCanvasCursor();
    requestInteractionLayerRender();
    if (event.type === "pointercancel") return true;
    if (!box || box.w * state.scale < 4 || box.h * state.scale < 4) {
      setStatusKey("areaEraseTooSmall");
      return true;
    }
    eraseInkRegion(box);
    return true;
  }
  function pressureWidth(e) {
    if (e.pointerType !== "pen" || !Number.isFinite(e.pressure) || e.pressure <= 0) return state.pen;
    return Math.max(3, Math.min(16, state.pen * (0.72 + e.pressure * 0.7)));
  }
  function logicalWidth(cssWidth) {
    const maximum = state.mode === "eraser" ? 1600 : 320;
    return Math.max(1, Math.min(maximum, cssWidth / Math.max(0.03, state.scale)));
  }
  function drawPreview(s, context = ctx) {
    const ctx = context;
    ctx.strokeStyle = s.erase ? "#dc262666" : `${state.inkColor}88`;
    ctx.lineWidth = s.size;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s.a.x, s.a.y);
    ctx.lineTo(s.b.x, s.b.y);
    ctx.stroke();
  }
  function clonePendingHistoryItem(item) {
    if (!item) return null;
    return {
      ...item,
      command:item.command ? { ...item.command } : item.command,
      textCommand:item.textCommand ? { ...item.textCommand } : item.textCommand,
      animationPlayback:item.animationPlayback ? { ...item.animationPlayback } : item.animationPlayback,
      bounds:item.bounds ? { ...item.bounds } : item.bounds,
    };
  }
  function clonePendingHistoryDraft(pending) {
    if (!pending) return null;
    const clone = {
      ...pending,
      command:pending.command ? { ...pending.command } : pending.command,
      textCommand:pending.textCommand ? { ...pending.textCommand } : pending.textCommand,
      animationPlayback:pending.animationPlayback ? { ...pending.animationPlayback } : pending.animationPlayback,
      resolves:[],
      resolve:null,
    };
    if (pending.items) clone.items = pending.items.map(clonePendingHistoryItem);
    return clone;
  }
