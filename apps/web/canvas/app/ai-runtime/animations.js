// Moving an animation, and finishing a drawing.
  function animationPointerHit(point, pointerType = "mouse") {
    if (!pluginEnabled("animation")) return null;
    const selected = selectedAnimation(),
      radius = (pointerType === "touch" ? 24 : 14) / state.scale;
    if (selected) {
      const box = animationBox(selected);
      if (animationEditChromeVisible()) {
        const handle = 14 / state.scale,
          actionRadius = pointerType === "touch" ? 22 / state.scale : Math.max(handle * 0.8, 9 / state.scale),
          actions = draftActionPoints(box, handle, false, true),
          controls = [
            ...Object.entries(actions).map(([hit, target]) => ({ hit, target, radius: actionRadius })),
            { hit: "resize", target: { x: box.x + box.w, y: box.y + box.h }, radius },
            { hit: "width", target: { x: box.x + box.w + handle * 0.08, y: box.y + box.h / 2 }, radius },
            { hit: "height", target: { x: box.x + box.w / 2, y: box.y + box.h + handle * 0.08 }, radius },
          ];
        const control = controls
          .map((item) => ({ ...item, distance: Math.hypot(point.x - item.target.x, point.y - item.target.y) }))
          .filter((item) => item.distance <= item.radius)
          .sort((a, b) => a.distance - b.distance)[0];
        if (control) return { animation: selected, hit: control.hit };
      }
      if (point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return { animation: selected, hit: "move" };
    }
    const animations = visibleAnimations();
    for (let index = animations.length - 1; index >= 0; index--) {
      const animation = animations[index],
        box = animationBox(animation);
      if (point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return { animation, hit: "move" };
    }
    return null;
  }
  function beginAnimationGesture(event, point, result) {
    if (!result?.animation) return false;
    if (result.hit === "accept") return acceptAnimationEdit() || true;
    if (result.hit === "cancel") return cancelAnimationEdit() || true;
    if (state.selection) commitSelection();
    beginAnimationEdit(result.animation);
    state.animationGesture = {
      id: event.pointerId,
      animation: result.animation,
      hit: result.hit,
      startPoint: point,
      start: animationBox(result.animation),
      changed: false,
    };
    if (!refreshHandObjectToolbar()) showAnimationControls();
    setCanvasCursor(result.hit === "resize" ? "nwse-resize" : result.hit === "width" ? "ew-resize" : result.hit === "height" ? "ns-resize" : "grabbing");
    setStatusKey("animationSelected");
    requestAnimationLayerRender();
    requestInteractionLayerRender();
    return true;
  }
  function updateAnimationGesture(event) {
    const gesture = state.animationGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    const point = clientPoint(event),
      animation = gesture.animation,
      dx = point.x - gesture.startPoint.x,
      dy = point.y - gesture.startPoint.y;
    if (gesture.hit === "resize") {
      const ratio = gesture.start.w / gesture.start.h,
        targetWidth = Math.max(80, Math.max(point.x - gesture.start.x, (point.y - gesture.start.y) * ratio)),
        width = Math.min(SIZE - gesture.start.x, targetWidth),
        height = Math.min(SIZE - gesture.start.y, width / ratio);
      animation.w = width;
      animation.h = height;
    } else if (gesture.hit === "width") {
      animation.w = Math.max(80, Math.min(SIZE - gesture.start.x, point.x - gesture.start.x));
    } else if (gesture.hit === "height") {
      animation.h = Math.max(80, Math.min(SIZE - gesture.start.y, point.y - gesture.start.y));
    } else {
      animation.x = Math.max(0, Math.min(SIZE - animation.w, gesture.start.x + dx));
      animation.y = Math.max(0, Math.min(SIZE - animation.h, gesture.start.y + dy));
    }
    gesture.changed ||= Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01;
    requestAnimationLayerRender();
    requestInteractionLayerRender();
    return true;
  }
  function finishAnimationGesture(event) {
    const gesture = state.animationGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    state.animationGesture = null;
    resetCanvasCursor();
    if (gesture.changed && state.animationEdit) state.animationEdit.changed = true;
    if (!refreshHandObjectToolbar()) showAnimationControls();
    requestAnimationLayerRender();
    requestInteractionLayerRender();
    return true;
  }
  function deselectAnimation() {
    if (!state.selectedAnimationId) return;
    acceptAnimationEdit();
  }
  function isMousePan(e) {
    return e.pointerType === "mouse" && (e.button === 1 || e.altKey);
  }
  function finishDrawing(pointerType) {
    if (!state.drawing) return;
    const d = state.drawing;
    commitLiveInkDrawing(d);
    const feedbackPadding=Math.max(2,d.size||1);
    mcpRecordFeedback("stroke",{x:d.bbox.x-feedbackPadding,y:d.bbox.y-feedbackPadding,w:d.bbox.w+feedbackPadding*2,h:d.bbox.h+feedbackPadding*2});
    state.drawing = null;
    requestAnimationFrame(() => {
      if (!state.drawing) view.classList.remove("is-drawing");
    });
    scheduleLiveInkLayerWarmup();
    const shouldRequest = !d.erase;
    let refineCandidate = null;
    if (shouldRequest) {
      for (const point of d.trail) state.hotspotTrail.push(point);
      if (state.hotspotTrail.length > 512) state.hotspotTrail.splice(0, state.hotspotTrail.length - 512);
      refineCandidate = latchWidgetRefineCandidate(d);
    } else {
      recomputeDirtyBounds();
      filterErasedDirtyHotspots(d.dirtyMaskTouched);
      refineCandidate = relatchWidgetRefineCandidateFromDirty();
    }
    notePendingContinuedInput(d);
    state.autoEligible ||= shouldRequest;
    saveUserCanvasChange();
    if (state.dirty && state.autoEligible && !refineCandidate) schedule();
    if (typeof smartSuggestDrawingFinished === "function") smartSuggestDrawingFinished(d);
    requestInteractionLayerRender();
    if (shouldRequest || d.erase) setStatusKey(refineCandidate ? "widgetRefinePending" : state.pending?.items ? "batchDraftReady" : state.pending ? "draftReady" : "ready");
  }
