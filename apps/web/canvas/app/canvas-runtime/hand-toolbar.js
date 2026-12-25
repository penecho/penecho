// The toolbar an object shows in Hand mode.
  function expireHandObjectToolbars() {
    state.handToolbarTimer = 0;
    const now = Date.now();
    for (const [key, record] of [...state.handToolbarTargets]) {
      if (!handToolbarObject(record)) {
        finishHandToolbarHide(key);
        continue;
      }
      if (handToolbarHasActiveOperation(record)) continue;
      if (record.hiding && record.hideAt <= now) finishHandToolbarHide(key);
      else if (!record.hiding && record.expiresAt <= now) {
        record.hiding = true;
        record.hideAt = now + HAND_OBJECT_TOOLBAR_FADE_MS;
      }
    }
    requestInteractionLayerRender();
    scheduleHandObjectToolbarTick();
  }
  function clearHandToolbarTarget(kind = "", id = "", options = {}) {
    const key = kind && id ? handToolbarKey(kind, id) : state.handToolbarActiveKey;
    if (!key || !state.handToolbarTargets.has(key)) return false;
    if (options.preserveInactive !== false && kind && id && state.handToolbarActiveKey !== key) return false;
    state.handToolbarTargets.delete(key);
    if (state.handToolbarActiveKey === key) state.handToolbarActiveKey = null;
    if (state.handHoverKey === key) state.handHoverKey = null;
    for (const [pointerId, focus] of state.handPointerFocusKeys) if (focus.key === key) state.handPointerFocusKeys.delete(pointerId);
    for (const [pointerId, operation] of state.handToolbarOperationPointers) if (operation.key === key) state.handToolbarOperationPointers.delete(pointerId);
    scheduleHandObjectToolbarTick();
    return true;
  }
  function clearHandToolbarTargets(kind = "") {
    let changed = false;
    for (const [key, record] of [...state.handToolbarTargets]) {
      if (kind && record.kind !== kind) continue;
      state.handToolbarTargets.delete(key);
      if (state.handToolbarActiveKey === key) state.handToolbarActiveKey = null;
      if (state.handHoverKey === key) state.handHoverKey = null;
      for (const [pointerId, focus] of state.handPointerFocusKeys) if (focus.key === key) state.handPointerFocusKeys.delete(pointerId);
      for (const [pointerId, operation] of state.handToolbarOperationPointers) if (operation.key === key) state.handToolbarOperationPointers.delete(pointerId);
      changed = true;
    }
    if (changed) scheduleHandObjectToolbarTick();
    return changed;
  }
  function hideHandObjectToolbar({ key = state.handToolbarActiveKey, animate = true, all = false } = {}) {
    const keys = all ? [...state.handToolbarTargets.keys()] : key ? [key] : [];
    if (!keys.length) return false;
    const now = Date.now();
    for (const targetKey of keys) {
      const record = state.handToolbarTargets.get(targetKey);
      if (!record) continue;
      if (!animate || HAND_OBJECT_TOOLBAR_FADE_MS <= 0) finishHandToolbarHide(targetKey);
      else if (!record.hiding) {
        record.hiding = true;
        record.hideAt = now + HAND_OBJECT_TOOLBAR_FADE_MS;
      }
    }
    requestInteractionLayerRender();
    scheduleHandObjectToolbarTick();
    return true;
  }
  function refreshHandObjectToolbar(target = state.handToolbarActiveKey) {
    const record = handToolbarRecord(target);
    if (!record || !handToolbarObject(record)) return false;
    record.expiresAt = Date.now() + HAND_OBJECT_TOOLBAR_VISIBLE_MS;
    record.hiding = false;
    record.hideAt = 0;
    scheduleHandObjectToolbarTick();
    if (record.kind === "animation" && state.handToolbarActiveKey === handToolbarKey(record.kind, record.id)) showAnimationControls(HAND_OBJECT_TOOLBAR_VISIBLE_MS + HAND_OBJECT_TOOLBAR_FADE_MS);
    requestInteractionLayerRender();
    return true;
  }
  function ensureHandToolbarRecord(kind, object) {
    const allowed = ["select", "hand", "pen"].includes(state.mode);
    if (!allowed || !object?.id || !["widget", "image", "animation", "text-box"].includes(kind)) return null;
    const key = handToolbarKey(kind, object.id);
    let record = state.handToolbarTargets.get(key);
    if (!record) {
      record = { kind, id:object.id, expanded:false, expiresAt:Date.now() + HAND_OBJECT_TOOLBAR_VISIBLE_MS, hiding:false, hideAt:0, holds:new Set() };
      state.handToolbarTargets.set(key, record);
    }
    return { key, record };
  }
  function setHandToolbarHold(key, token, held) {
    const record = handToolbarRecord(key);
    if (!record || !token) return false;
    if (!(record.holds instanceof Set)) record.holds = new Set();
    if (held) record.holds.add(token);
    else record.holds.delete(token);
    record.expiresAt = Date.now() + HAND_OBJECT_TOOLBAR_VISIBLE_MS;
    record.hiding = false;
    record.hideAt = 0;
    scheduleHandObjectToolbarTick();
    requestInteractionLayerRender();
    return true;
  }
  function focusHandObject(kind, object, token = "") {
    const ensured = ensureHandToolbarRecord(kind, object);
    if (!ensured) return "";
    const previousKey = state.handToolbarActiveKey;
    if (previousKey && previousKey !== ensured.key) finishHandToolbarHide(previousKey);
    for (const key of [...state.handToolbarTargets.keys()]) {
      if (key !== ensured.key) finishHandToolbarHide(key);
    }
    if (kind === "widget") commitWidgetToolbarFront(object);
    state.handToolbarActiveKey = ensured.key;
    ensured.record.expanded = true;
    if (token) ensured.record.holds.add(token);
    ensured.record.expiresAt = Date.now() + HAND_OBJECT_TOOLBAR_VISIBLE_MS;
    ensured.record.hiding = false;
    ensured.record.hideAt = 0;
    scheduleHandObjectToolbarTick();
    requestInteractionLayerRender();
    return ensured.key;
  }
  function releaseHandObjectFocus(key, token) {
    return setHandToolbarHold(key, token, false);
  }
  function beginHandToolbarOperation(pointerId, key) {
    if (!Number.isInteger(pointerId) || !key) return false;
    const token = `operation:${pointerId}`;
    state.handToolbarOperationPointers.set(pointerId, { key, token });
    return setHandToolbarHold(key, token, true);
  }
  function finishHandToolbarOperation(pointerId) {
    const operation = state.handToolbarOperationPointers.get(pointerId);
    if (!operation) return false;
    state.handToolbarOperationPointers.delete(pointerId);
    return releaseHandObjectFocus(operation.key, operation.token);
  }
  function activateHandObjectToolbar(target) {
    const record = handToolbarRecord(target),
      object = handToolbarObject(record);
    if (!record || !object) return false;
    const key = handToolbarKey(record.kind, record.id),
      previousKey = state.handToolbarActiveKey;
    if (previousKey && previousKey !== key) finishHandToolbarHide(previousKey);
    for (const targetKey of [...state.handToolbarTargets.keys()]) {
      if (targetKey !== key) finishHandToolbarHide(targetKey);
    }
    state.handToolbarActiveKey = key;
    record.expanded = true;
    let activated = true;
    if (record.kind === "widget") activated = beginWidgetEdit(object);
    else if (record.kind === "image") activated = beginImageEdit(object);
    else if (record.kind === "animation") activated = beginAnimationEdit(object);
    else activated = state.textBoxes.includes(object) && !state.textEditors.size;
    if (!activated) {
      record.expanded = false;
      state.handToolbarActiveKey = null;
      return false;
    }
    if (record.kind === "widget") commitWidgetToolbarFront(object);
    else if (record.kind === "image") bringImageToFront(object);
    else if (record.kind === "text-box") bringTextBoxToFront(object);
    if (record.kind === "animation") showAnimationControls(HAND_OBJECT_TOOLBAR_VISIBLE_MS + HAND_OBJECT_TOOLBAR_FADE_MS);
    refreshHandObjectToolbar(key);
    return true;
  }
  function showHandObjectToolbar(kind, object) {
    if (kind === "text-box") return editTextBox(object);
    const ensured = ensureHandToolbarRecord(kind, object);
    if (!ensured) return false;
    const { key } = ensured;
    if (!activateHandObjectToolbar(key)) {
      state.handToolbarTargets.delete(key);
      scheduleHandObjectToolbarTick();
      return false;
    }
    requestInteractionLayerRender();
    return true;
  }
  function widgetAtPoint(point) {
    const widgets = visibleWidgets();
    for (let index = widgets.length - 1; index >= 0; index--) {
      const widget = widgets[index], box = widgetBox(widget);
      if (!widget.pending && point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return widget;
    }
    return null;
  }
  function handObjectToolbarTargetAtPoint(point) {
    if (!point || !valid(point)) return null;
    const textBox = textBoxAtPoint(point),
      image = imageAtPoint(point),
      widget = widgetAtPoint(point),
      placed = state.frontPlacedCanvasObjectKind === "text-box"
        ? [{ kind:"text-box", object:textBox }, { kind:"image", object:image }]
        : [{ kind:"image", object:image }, { kind:"text-box", object:textBox }],
      ordered = state.frontCanvasObjectKind === "widget"
        ? [{ kind:"widget", object:widget }, ...placed]
        : [...placed, { kind:"widget", object:widget }],
      target = widget && (state.selectedWidgetId === widget.id || state.interactingWidgetId === widget.id)
        ? { kind:"widget", object:widget }
        : textBox ? { kind:"text-box", object:textBox } : ordered.find(candidate => candidate.object);
    if (target) return target;
    const animation = animationPointerHit(point)?.animation;
    if (animation) return { kind:"animation", object:animation };
    return null;
  }
  function updateHandObjectHover() {
    const previousKey = state.handHoverKey || "";
    state.handHoverKey = "";
    if (previousKey) releaseHandObjectFocus(previousKey, "canvas-hover");
    return false;
  }
  function beginHandObjectFocus(event, point) {
    if (state.mode !== "select" || Number(event.button) !== 0) return false;
    const target = handObjectToolbarTargetAtPoint(point);
    if (!target) return false;
    // Focus raises the selected Widget through focusHandObject.
    if (target.kind === "image") bringImageToFront(target.object);
    else if (target.kind === "text-box") bringTextBoxToFront(target.object);
    const token = `pointer:${event.pointerId}`,
      key = focusHandObject(target.kind, target.object, token);
    if (!key) return false;
    state.handPointerFocusKeys.set(event.pointerId, { key, token });
    return true;
  }
  function updateHandObjectFocus(event) {
    const focus = state.handPointerFocusKeys.get(event.pointerId);
    if (!focus) return false;
    refreshHandObjectToolbar(focus.key);
    return true;
  }
  function finishHandObjectFocus(event) {
    const focus = state.handPointerFocusKeys.get(event.pointerId);
    if (!focus) return false;
    state.handPointerFocusKeys.delete(event.pointerId);
    releaseHandObjectFocus(focus.key, focus.token);
    return true;
  }
  function beginWidgetOwnedHandGesture(id) {
    state.handWidgetPointerIds.add(id);
    state.handGestureIncludesWidget = true;
    state.panGesture = null;
    state.touchGesture = null;
    setNavigating(false);
  }
  function finishWidgetOwnedHandGesture(id) {
    state.handWidgetPointerIds.delete(id);
    if (!state.handWidgetPointerIds.size && !state.touches.size) state.handGestureIncludesWidget = false;
  }
  function clearWidgetOwnedHandGestures(widget = null) {
    const pointerPrefix = widget ? `widget-host:${widget.id}:` : "",
      belongsToWidget = (id) => !pointerPrefix || String(id).startsWith(pointerPrefix),
      ids = new Set([...state.handWidgetPointerIds, ...widgetHostPointerAnchors.keys()].filter(belongsToWidget)),
      ownsDrag = Boolean(widget && state.widgetGesture?.widget === widget),
      hadWidgetGesture = ownsDrag || ids.size > 0 || !widget && state.handGestureIncludesWidget;
    if (!hadWidgetGesture) return false;
    for (const id of ids) {
      finishHandObjectFocus({ pointerId:id });
      finishWidgetRefineTouch(id);
    }
    if (widget) {
      for (const id of ids) {
        state.handWidgetPointerIds.delete(id);
        widgetHostPointerAnchors.delete(id);
      }
      if (ownsDrag) {
        widget.shell?.classList.remove("is-resizing");
        state.widgetGesture = null;
        resetCanvasCursor();
      }
      state.handGestureIncludesWidget = Boolean(state.handWidgetPointerIds.size || widgetHostPointerAnchors.size);
    } else {
      state.handWidgetPointerIds.clear();
      widgetHostPointerAnchors.clear();
      state.handGestureIncludesWidget = false;
    }
    return true;
  }
  function beginCanvasWidgetGestureResetTap(event, point) {
    canvasWidgetGestureResetTap = null;
    if (state.mode !== "select" || !state.handGestureIncludesWidget && !state.handWidgetPointerIds.size && !widgetHostPointerAnchors.size) return false;
    if (!["mouse", "touch"].includes(event.pointerType) || event.pointerType === "mouse" && Number(event.button) !== 0) return false;
    if (event.isPrimary === false || state.pointers.size || !point || !valid(point) || handObjectToolbarTargetAtPoint(point)) return false;
    canvasWidgetGestureResetTap = { id:event.pointerId, startX:event.clientX, startY:event.clientY };
    return true;
  }
  function updateCanvasWidgetGestureResetTap(event) {
    const tap = canvasWidgetGestureResetTap;
    if (!tap || tap.id !== event.pointerId) return false;
    if (state.pointers.size > 1 || Math.hypot(event.clientX - tap.startX, event.clientY - tap.startY) > HAND_WIDGET_GESTURE_RESET_TAP_PX) {
      canvasWidgetGestureResetTap = null;
      return false;
    }
    return true;
  }
  function finishCanvasWidgetGestureResetTap(event) {
    const tap = canvasWidgetGestureResetTap;
    if (!tap || tap.id !== event.pointerId) return false;
    canvasWidgetGestureResetTap = null;
    if (state.mode !== "select" || event.type === "pointercancel" || state.pointers.size || state.touches.size
      || Math.hypot(event.clientX - tap.startX, event.clientY - tap.startY) > HAND_WIDGET_GESTURE_RESET_TAP_PX) return false;
    return clearWidgetOwnedHandGestures();
  }
  function cancelCanvasWidgetGestureResetTap() {
    canvasWidgetGestureResetTap = null;
  }
