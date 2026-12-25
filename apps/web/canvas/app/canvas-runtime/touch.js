// Two fingers: moving and zooming.
  function beginTouchGesture() {
    if (state.navigationLocked || state.touches.size < 2) return;
    const ids = [...state.touches.keys()].slice(0, 2),
      screenPoints = ids.map((id) => state.touches.get(id)),
      points = screenPoints.map((point) => canvasClientPosition(point.x, point.y));
    state.touchGesture = {
      ids,
      center: {
        x: (points[0].x + points[1].x) / 2,
        y: (points[0].y + points[1].y) / 2,
      },
      distance: Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)),
      scale: state.scale,
      panX: state.panX,
      panY: state.panY,
    };
    state.panGesture = null;
  }
  function updateTouchGesture() {
    const g = state.touchGesture;
    if (!g) return false;
    if (state.navigationLocked) {
      setNavigating(true);
      return false;
    }
    const points = g.ids.map((id) => state.touches.get(id));
    if (points.some((p) => !p)) return false;
    const first = canvasClientPosition(points[0].x, points[0].y),
      second = canvasClientPosition(points[1].x, points[1].y),
      center = { x:(first.x + second.x) / 2, y:(first.y + second.y) / 2 },
      distance = Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
      next = Math.max(0.03, Math.min(2, (g.scale * distance) / g.distance)),
      anchorX = (g.center.x - g.panX) / g.scale,
      anchorY = (g.center.y - g.panY) / g.scale,
      previousPanX = state.panX,
      previousPanY = state.panY,
      previousScale = state.scale;
    state.scale = next;
    state.panX = center.x - anchorX * next;
    state.panY = center.y - anchorY * next;
    requestCoordinatesUpdate();
    setNavigating(true);
    requestCanvasNavigationPreview(previousPanX, previousPanY, previousScale);
    return true;
  }
  function moveCanvas(dx, dy) {
    if (state.navigationLocked) {
      setNavigating(true);
      return false;
    }
    const delta = canvasClientDelta(dx, dy),
      previousPanX = state.panX,
      previousPanY = state.panY;
    state.panX += delta.x;
    state.panY += delta.y;
    requestCanvasNavigationPreview(previousPanX, previousPanY);
    return true;
  }
  function zoomCanvasAt(clientX, clientY, deltaY) {
    if (!Number.isFinite(deltaY) || deltaY === 0) return false;
    if (state.navigationLocked) {
      setNavigating(true);
      return false;
    }
    const point = canvasClientPosition(clientX, clientY),
      factor = Math.exp(-Math.max(-300, Math.min(300, deltaY)) * .002),
      next = Math.max(0.03, Math.min(2, state.scale * factor)),
      px = point.x,
      py = point.y,
      previousPanX = state.panX,
      previousPanY = state.panY,
      previousScale = state.scale;
    state.panX = px - ((px - state.panX) * next) / state.scale;
    state.panY = py - ((py - state.panY) * next) / state.scale;
    state.scale = next;
    requestCoordinatesUpdate();
    requestCanvasNavigationPreview(previousPanX, previousPanY, previousScale);
    wheelNavigating();
    return true;
  }
  function valid(p) {
    return p.x >= 0 && p.x <= SIZE && p.y >= 0 && p.y <= SIZE;
  }
  function zoomCanvasBy(factor) {
    if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return false;
    const rect = view.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    // zoomCanvasAt clamps one wheel step to +/-300, so larger jumps (reset to 100%) take a few steps.
    let remaining = -Math.log(factor) / .002, changed = false;
    for (let step = 0; step < 8 && Math.abs(remaining) > 1e-6; step += 1) {
      const delta = Math.max(-300, Math.min(300, remaining));
      if (!zoomCanvasAt(x, y, delta)) break;
      changed = true;
      remaining -= delta;
    }
    return changed;
  }
  function mergeDirty(x, y, p = 10) {
    const a = {
      x: Math.max(0, x - p),
      y: Math.max(0, y - p),
      w: Math.min(SIZE, x + p) - Math.max(0, x - p),
      h: Math.min(SIZE, y + p) - Math.max(0, y - p),
    };
    if (!state.dirty) state.dirty = a;
    else {
      const b = state.dirty,
        x1 = Math.min(a.x, b.x),
        y1 = Math.min(a.y, b.y),
        x2 = Math.max(a.x + a.w, b.x + b.w),
        y2 = Math.max(a.y + a.h, b.y + b.h);
      state.dirty = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
  }
  function restoreDirty(box) {
    if (state.dirtyInkTiles.size || state.dirtyImageIds.size || state.dirtyTextBoxIds.size) {
      const tracked = recomputeDirtyBounds();
      if (tracked) return;
    }
    if (!box) return;
    mergeDirtyBox(box);
  }
  function invalidateRecognition() {
    supersedeActiveAI("recognition-invalidated");
    clearTimeout(state.timer);
    state.timer = 0;
    clearWidgetRefineCandidate();
    state.recognitionGeneration++;
    state.hotspotTrail = [];
    clearDirtyContributionTracking();
    state.dirty = null;
    state.autoEligible = false;
    state.lastUserBox = null;
    state.dirtyHistoryBefore = null;
  }
  function cloneCanvas(source) {
    if (!source) return null;
    const copy = document.createElement("canvas");
    copy.width = copy.height = TILE;
    copy.getContext("2d").drawImage(source, 0, 0);
    return copy;
  }
