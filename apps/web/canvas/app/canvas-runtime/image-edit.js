// Moving, sizing, merging and adding a picture.
  function beginImageEdit(item) {
    if (!item || !state.images.includes(item)) return false;
    if (typeof cancelSmartSuggest === "function") cancelSmartSuggest("image-edit");
    if (state.imageEdit?.id === item.id) {recordImagesBefore();return true;}
    if (state.widgetEdit) acceptWidgetEdit();
    if (state.animationEdit) acceptAnimationEdit();
    if (state.imageEdit) acceptImageEdit({ restoreMode:false });
    recordImagesBefore();
    state.selectedImageId = item.id;
    state.imageEdit = {
      id:item.id,
      before:imageLayout(item),
      beforeIndex:state.images.indexOf(item),
      beforeFrontCanvasObjectKind:state.frontCanvasObjectKind,
      beforeFrontPlacedCanvasObjectKind:state.frontPlacedCanvasObjectKind,
      changed:false,
    };
    requestInteractionLayerRender();
    setStatusKey("imageSelected");
    return true;
  }
  function acceptImageEdit(options) {
    options ||= {};
    const restoreMode = options.restoreMode !== false;
    const edit = state.imageEdit;
    if (edit) clearHandToolbarTarget("image", edit.id);
    state.imageGesture = null;
    state.imageEdit = null;
    state.selectedImageId = null;
    let refineCandidate = null;
    if (edit?.changed) {
      state.userRevision++;
      saveUserCanvasChange();
    } else if (edit) state.imageHistoryBefore = null;
    if (edit && state.dirtyImageIds.has(edit.id)) {
      recomputeDirtyBounds();
      refineCandidate = relatchWidgetRefineCandidateFromDirty();
    }
    requestRender();
    if (edit) setStatusKey(options.showHint ? "imagePlaced" : "ready");
    if (edit && restoreMode) finishManualImageHandMode();
    else if (edit) state.imageHandReturnMode = null;
    if (edit && state.dirtyImageIds.has(edit.id) && typeof smartSuggestObjectsChanged === "function") smartSuggestObjectsChanged();
    if (edit && state.mode !== "hand" && !refineCandidate) schedule();
    return Boolean(edit);
  }
  function cancelImageEdit() {
    const edit = state.imageEdit,
      item = edit ? state.images.find((candidate) => candidate.id === edit.id) : null;
    if (edit) clearHandToolbarTarget("image", edit.id);
    if (item) {
      Object.assign(item, edit.before);
      setImageStackIndex(item, edit.beforeIndex);
      restoreCanvasObjectFrontKinds(edit.beforeFrontCanvasObjectKind, edit.beforeFrontPlacedCanvasObjectKind);
    }
    state.imageHistoryBefore = null;
    state.imageGesture = null;
    state.imageEdit = null;
    state.selectedImageId = null;
    let refineCandidate = null;
    if (edit && state.dirtyImageIds.has(edit.id)) {
      recomputeDirtyBounds();
      refineCandidate = relatchWidgetRefineCandidateFromDirty();
    }
    requestRender();
    if (edit) setStatusKey("ready");
    if (edit) finishManualImageHandMode();
    if (edit && state.dirtyImageIds.has(edit.id) && typeof smartSuggestObjectsChanged === "function") smartSuggestObjectsChanged();
    if (edit && state.mode !== "hand" && !refineCandidate) schedule();
    return Boolean(edit);
  }
  function imageControlHit(item, point, pointerType = "mouse") {
    const box = imageBox(item),
      resize = widgetResizeHit(box, point, pointerType);
    if (resize) return resize;
    return point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h ? "move" : null;
  }
  function imageAtPoint(point) {
    for (let index = state.images.length - 1; index >= 0; index--) {
      const item = state.images[index], box = imageBox(item);
      if (point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return item;
    }
    return null;
  }
  function imagePointerHit(point, pointerType = "mouse", includeUnselected = false) {
    const selected = selectedImage();
    if (selected && state.imageEdit) {
      const hit = imageControlHit(selected, point, pointerType);
      if (hit) return { image:selected, hit };
    }
    if (!includeUnselected) return null;
    const item = imageAtPoint(point);
    return item ? { image:item, hit:"move" } : null;
  }
  function imageResizeCursor(point, pointerType = "mouse") {
    const hit = imagePointerHit(point, pointerType, false)?.hit;
    return hit === "resize" ? "nwse-resize" : hit === "width" ? "ew-resize" : hit === "height" ? "ns-resize" : "";
  }
  function resizeImageBox(start, point, hit) {
    const minimumWidth = 80, minimumHeight = 80,
      maximumWidth = SIZE - start.x,
      maximumHeight = SIZE - start.y;
    if (hit === "width") return { ...start, w:Math.max(minimumWidth, Math.min(maximumWidth, point.x - start.x)) };
    if (hit === "height") return { ...start, h:Math.max(minimumHeight, Math.min(maximumHeight, point.y - start.y)) };
    const minimumScale = Math.max(minimumWidth / start.w, minimumHeight / start.h),
      maximumScale = Math.min(maximumWidth / start.w, maximumHeight / start.h),
      requestedScale = Math.max((point.x - start.x) / start.w, (point.y - start.y) / start.h),
      scale = Math.max(minimumScale, Math.min(maximumScale, requestedScale));
    return { ...start, w:start.w * scale, h:start.h * scale };
  }
  function beginImageGesture(event, point, result) {
    if (!result?.image) return false;
    beginImageEdit(result.image);
    bringImageToFront(result.image);
    state.imageGesture = {
      id:event.pointerId,
      image:result.image,
      hit:result.hit,
      startPoint:point,
      start:imageLayout(result.image),
      changed:false,
    };
    setCanvasCursor(["resize-ne", "resize-sw"].includes(result.hit) ? "nesw-resize" : result.hit.startsWith("resize") ? "nwse-resize" : result.hit === "width" ? "ew-resize" : result.hit === "height" ? "ns-resize" : "grabbing");
    requestInteractionLayerRender();
    return true;
  }
  function updateImageGesture(event) {
    const gesture = state.imageGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    const point = clientPoint(event), item = gesture.image;
    if (gesture.hit === "move") {
      item.x = Math.max(0, Math.min(SIZE - item.w, gesture.start.x + point.x - gesture.startPoint.x));
      item.y = Math.max(0, Math.min(SIZE - item.h, gesture.start.y + point.y - gesture.startPoint.y));
    } else Object.assign(item, resizeImageBox(gesture.start, point, gesture.hit));
    gesture.changed = ["x", "y", "w", "h"].some((key) => Math.abs(item[key] - gesture.start[key]) > 0.01);
    requestRender();
    requestInteractionLayerRender();
    return true;
  }
  function finishImageGesture(event) {
    const gesture = state.imageGesture;
    if (!gesture || gesture.id !== event.pointerId) return false;
    state.imageGesture = null;
    resetCanvasCursor();
    if (gesture.changed && state.imageEdit?.id === gesture.image.id) state.imageEdit.changed = true;
    refreshHandObjectToolbar();
    requestInteractionLayerRender();
    return true;
  }
  function deleteImage(item) {
    if (!item || !state.images.includes(item)) return false;
    const edited = state.imageEdit?.id === item.id;
    clearHandToolbarTarget("image", item.id, { preserveInactive:false });
    recordImagesBefore();
    state.images = state.images.filter((candidate) => candidate !== item);
    state.dirtyImageIds.delete(item.id);
    recomputeDirtyBounds();
    if (state.selectedImageId === item.id) {
      state.selectedImageId = null;
      state.imageEdit = null;
      state.imageGesture = null;
    }
    state.userRevision++;
    saveUserCanvasChange();
    if (edited) finishManualImageHandMode();
    if (state.mode !== "hand") schedule();
    requestRender();
    setStatusKey("imageDeleted");
    return true;
  }
  function mergeImage(item, options = null) {
    options ||= {};
    if (!item || !state.images.includes(item)) return false;
    clearHandToolbarTarget("image", item.id, { preserveInactive:false });
    const edited = state.imageEdit?.id === item.id;
    recordImagesBefore();
    const box = imageBox(item);
    invalidateSharpOverlays(box);
    const x0 = Math.max(0, Math.floor(box.x / TILE)),
      y0 = Math.max(0, Math.floor(box.y / TILE)),
      x1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.ceil((box.x + box.w) / TILE) - 1),
      y1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.ceil((box.y + box.h) / TILE) - 1);
    for (let ty = y0; ty <= y1; ty++)
      for (let tx = x0; tx <= x1; tx++) {
        recordBefore(tx, ty);
        const canvas = tile(tx, ty);
        canvas.getContext("2d").drawImage(item.image, item.x - tx * TILE, item.y - ty * TILE, item.w, item.h);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(key(tx, ty));
        extendInkBounds(key(tx, ty), {
          x: Math.max(0, item.x - tx * TILE),
          y: Math.max(0, item.y - ty * TILE),
          w: Math.min(TILE, item.x + item.w - tx * TILE) - Math.max(0, item.x - tx * TILE),
          h: Math.min(TILE, item.y + item.h - ty * TILE) - Math.max(0, item.y - ty * TILE),
        });
      }
    trackMergedImageAsDirty(item, box);
    state.images = state.images.filter((candidate) => candidate !== item);
    state.dirtyImageIds.delete(item.id);
    if (state.selectedImageId === item.id) {
      state.selectedImageId = null;
      state.imageEdit = null;
      state.imageGesture = null;
    }
    state.userRevision++;
    recomputeDirtyBounds();
    if (edited) finishManualImageHandMode();
    state.autoEligible = true;
    saveUserCanvasChange();
    if (state.mode !== "hand") schedule();
    requestRender();
    setStatusKey("imageMerged");
    return true;
  }
  function importedImagePlacement(naturalW, naturalH) {
    const visible = viewportRect() || { x:0, y:0, w:SIZE, h:SIZE },
      { width, height } = canvasViewportMetrics(),
      maxW = Math.max(80, Math.min(6000, visible.w * 0.72, Math.max(240, width * 0.52) / state.scale)),
      maxH = Math.max(80, Math.min(6000, visible.h * 0.72, Math.max(200, height * 0.52) / state.scale)),
      scale = Math.min(maxW / naturalW, maxH / naturalH),
      w = Math.max(80, naturalW * scale),
      h = Math.max(80, naturalH * scale),
      x = Math.max(0, Math.min(SIZE - w, visible.x + (visible.w - w) / 2)),
      y = Math.max(0, Math.min(SIZE - h, visible.y + (visible.h - h) / 2));
    return { x, y, w, h };
  }
  function imageImportError(key) {
    const error = Error(t(key));
    error.statusKey = key;
    return error;
  }
  async function prepareImportedImage(file) {
    if (!(file instanceof Blob) || file.size <= 0 || file.size > MAX_IMAGE_SOURCE_BYTES) throw imageImportError("imageTooLarge");
    if (file.type && !file.type.toLowerCase().startsWith("image/")) throw imageImportError("imageUnsupported");
    let source;
    try { source = await imageFromBlob(file); } catch { throw imageImportError("imageUnsupported"); }
    const sourceW = source.naturalWidth || source.width,
      sourceH = source.naturalHeight || source.height;
    if (!Number.isFinite(sourceW) || !Number.isFinite(sourceH) || sourceW <= 0 || sourceH <= 0) throw imageImportError("imageUnsupported");
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / sourceW, MAX_IMAGE_DIMENSION / sourceH, Math.sqrt(MAX_IMAGE_PIXELS / (sourceW * sourceH))),
      naturalW = Math.max(1, Math.round(sourceW * scale)),
      naturalH = Math.max(1, Math.round(sourceH * scale)),
      canvas = offscreen(naturalW, naturalH),
      context = canvas.getContext("2d");
    context.drawImage(source, 0, 0, naturalW, naturalH);
    const blob = await canvasBlob(canvas, "image/webp", 0.92);
    canvas.width = canvas.height = 1;
    if (!blob || blob.size <= 0 || blob.size > MAX_IMAGE_SOURCE_BYTES) throw imageImportError("imageTooLarge");
    const image = await imageFromBlob(blob);
    return { blob, image, naturalW, naturalH };
  }
  function canvasIdentityGeneration() {
    return state.snapshotLoadGeneration;
  }
  async function addImageFile(file) {
    if (state.imageImporting) return;
    cancelWidgetRefinement("image-import-started");
    if (state.images.length >= MAX_VISIBLE_IMAGES) {
      setStatusKey("imageLimitReached");
      return;
    }
    if (selectionAIBusy()) {
      setStatusKey(selectionAIStatusKey());
      return;
    }
    const expectedIdentityGeneration = canvasIdentityGeneration();
    state.imageImporting = true;
    imagePickerButton.disabled = true;
    setStatusKey("imageLoading");
    try {
      const prepared = await prepareImportedImage(file);
      if (expectedIdentityGeneration !== canvasIdentityGeneration()) return;
      if (state.pending) acceptPending();
      if (state.pendingWidgetReplacement) rejectPendingWidget(AI_CANCELLED);
      else if (state.pendingWidget) acceptPendingWidget();
      if (state.images.length >= MAX_VISIBLE_IMAGES) throw imageImportError("imageLimitReached");
      if (state.selection) commitSelection();
      if (state.selection) {
        setStatusKey(selectionAIStatusKey());
        return;
      }
      if (state.widgetEdit) acceptWidgetEdit();
      if (state.animationEdit) acceptAnimationEdit();
      if (state.imageEdit) acceptImageEdit();
      recordImagesBefore();
      const item = imageRecord({
        id:`image-${state.nextImageId++}`,
        ...importedImagePlacement(prepared.naturalW, prepared.naturalH),
        ...prepared,
        sourceName:typeof file.name === "string" ? file.name : "",
      });
      if (!item) throw imageImportError("imageImportFailed");
      state.images.push(item);
      state.dirtyImageIds.add(item.id);
      mcpRecordFeedback("image",imageBox(item),item);
      recomputeDirtyBounds();
      state.autoEligible = true;
      state.userRevision++;
      saveUserCanvasChange();
      requestRender();
      enterManualImageHandMode();
      beginImageEdit(item);
      showHandObjectToolbar("image", item);
      if (typeof smartSuggestObjectsChanged === "function") smartSuggestObjectsChanged();
      setStatusKey("imageAdded");
    } catch (error) {
      setStatusKey(error?.statusKey || "imageImportFailed");
    } finally {
      state.imageImporting = false;
      imagePickerButton.disabled = false;
      imagePickerInput.value = "";
    }
  }
  function widgetBox(widget) {
    return { x: widget.x, y: widget.y, w: widget.w, h: widget.h };
  }
  function widgetLayout(widget) {
    return { ...widgetBox(widget), contentW:widget.contentW, contentH:widget.contentH, fitContent:widget.fitContent === true, fitContentAxes:widget.fitContentAxes || null };
  }
  function visibleWidgets(region = null) {
    if (!widgetRuntimeEnabled()) return [];
    return state.widgets.filter((widget) => !widget.hiddenForReplacement && pluginEnabled(widget.pluginId) && pluginManifests.has(widget.pluginId) && (!region || intersection(widgetBox(widget), region)));
  }
  function syncWidgetLayerOrder() {
    let stackIndex = 1;
    for (const widget of state.widgets) {
      const style = widget.styleRule?.style;
      if (style && style.zIndex !== String(stackIndex)) style.zIndex = String(stackIndex);
      stackIndex++;
    }
    const pendingStyle = state.pendingWidget?.styleRule?.style;
    if (pendingStyle && pendingStyle.zIndex !== String(stackIndex)) pendingStyle.zIndex = String(stackIndex);
    // Toolbars do not change the visual/hit-test stacking order.
  }
  function setWidgetStackIndex(widget, nextIndex) {
    const currentIndex = state.widgets.indexOf(widget);
    if (currentIndex < 0 || !Number.isInteger(nextIndex)) return false;
    nextIndex = Math.max(0, Math.min(state.widgets.length - 1, nextIndex));
    if (currentIndex === nextIndex) return false;
    state.widgets.splice(currentIndex, 1);
    state.widgets.splice(nextIndex, 0, widget);
    syncWidgetLayerOrder();
    return true;
  }
  function bringHtmlWidgetToFront(widget) {
    if (!widget || !state.widgets.includes(widget)) return false;
    const stackChanged = setWidgetStackIndex(widget, state.widgets.length - 1),
      layerChanged = setCanvasObjectFrontKind("widget"),
      changed = stackChanged || layerChanged;
    if (changed && state.widgetEdit?.id === widget.id) state.widgetEdit.changed = true;
    return changed;
  }
  function commitWidgetToolbarFront(widget) {
    if (!widget || !state.widgets.includes(widget)) return false;
    if (state.widgets.at(-1) === widget && state.frontCanvasObjectKind === "widget") return false;
    recordWidgetsBefore();
    const edit = state.widgetEdit?.id === widget.id ? state.widgetEdit : null,
      wasChanged = edit?.changed;
    bringHtmlWidgetToFront(widget);
    // Clicking a toolbar commits its order independently of a later edit/cancel.
    if (edit) {
      edit.beforeIndex = state.widgets.indexOf(widget);
      edit.beforeFrontCanvasObjectKind = state.frontCanvasObjectKind;
      edit.beforeFrontPlacedCanvasObjectKind = state.frontPlacedCanvasObjectKind;
      edit.changed = wasChanged;
    }
    state.userRevision++;
    saveUserCanvasChange();
    if (edit) recordWidgetsBefore();
    return true;
  }
  function raiseHandWidgetFromPress(widget) {
    if (!widget || state.viewMode || state.mode !== "hand" || state.spacePan) return false;
    return commitWidgetToolbarFront(widget);
  }
  // A plain click or tap inside a live Hand Widget (not a drag, scroll or
  // pinch) shows its toolbar. The Widget keeps receiving the click as well.
  function showHandWidgetToolbarFromTap(widget) {
    if (!widget || state.viewMode || state.mode !== "hand" || state.spacePan || state.interactingWidgetId || widget.pending
      || !state.widgets.includes(widget) || !visibleWidgets().includes(widget)) return false;
    if (!showHandObjectToolbar("widget", widget)) return false;
    if (widget.frame && document.activeElement === widget.frame) setHandToolbarHold(handToolbarKey("widget", widget.id), "widget-focus", true);
    return true;
  }
  function capturableWidgets(region = null) {
    const widgets = visibleWidgets(region),
      pending = state.pendingWidget;
    if (!pending || !pending.shell || pending.hiddenForReplacement || !pluginEnabled(pending.pluginId) || !pluginManifests.has(pending.pluginId)
      || region && !intersection(widgetBox(pending), region) || widgets.includes(pending)) return widgets;
    return [...widgets, pending];
  }
  const PRIVATE_WIDGET_FAVORITE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  function newPrivateWidgetFavoriteId() {
    const nativeId = globalThis.crypto?.randomUUID?.();
    if (PRIVATE_WIDGET_FAVORITE_ID.test(String(nativeId || ""))) return nativeId;
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
      const random = Math.floor(Math.random() * 16), value = character === "x" ? random : (random & 3) | 8;
      return value.toString(16);
    });
  }
