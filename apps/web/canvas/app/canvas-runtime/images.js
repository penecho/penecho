// Pictures on the Canvas, and which object lies over which.
  function imageHistoryRecord(item) {
    return {
      id:item.id,
      x:item.x,
      y:item.y,
      w:item.w,
      h:item.h,
      naturalW:item.naturalW,
      naturalH:item.naturalH,
      sourceName:item.sourceName,
      blob:item.blob,
      image:item.image,
      ...(item.plotExpression ? { plotExpression:item.plotExpression } : {}),
    };
  }
  function storedImageRecord(item) {
    return {
      id:item.id,
      x:item.x,
      y:item.y,
      w:item.w,
      h:item.h,
      naturalW:item.naturalW,
      naturalH:item.naturalH,
      sourceName:item.sourceName,
      blob:item.blob,
      ...(item.plotExpression ? { plotExpression:item.plotExpression } : {}),
    };
  }
  function imageRecord(item) {
    if (!item || typeof item !== "object" || !(item.blob instanceof Blob) || !item.image || item.blob.size <= 0 || item.blob.size > MAX_IMAGE_SOURCE_BYTES) return null;
    if (!n(item.x) || !n(item.y) || !n(item.w, item.naturalW > 0 ? 1 : 80) || !n(item.h, item.naturalH > 0 ? 1 : 80) || item.x + item.w > SIZE || item.y + item.h > SIZE) return null;
    const naturalW = Number(item.naturalW) || item.image.naturalWidth || item.image.width,
      naturalH = Number(item.naturalH) || item.image.naturalHeight || item.image.height,
      plotExpression = typeof item.plotExpression === "string" ? item.plotExpression.trim() : "";
    if (item.plotExpression !== undefined && (!plotExpression || plotExpression.length > 180)) return null;
    if (!n(naturalW, 1, MAX_IMAGE_DIMENSION) || !n(naturalH, 1, MAX_IMAGE_DIMENSION) || naturalW * naturalH > MAX_IMAGE_PIXELS) return null;
    return {
      id:typeof item.id === "string" && /^image-\d+$/.test(item.id) ? item.id : `image-${state.nextImageId++}`,
      x:Math.min(Math.round(item.x),SIZE-Math.round(item.w)),
      y:Math.min(Math.round(item.y),SIZE-Math.round(item.h)),
      w:Math.round(item.w),
      h:Math.round(item.h),
      naturalW:Math.round(naturalW),
      naturalH:Math.round(naturalH),
      sourceName:typeof item.sourceName === "string" ? item.sourceName.trim().slice(0, 160) : "",
      blob:item.blob,
      image:item.image,
      ...(plotExpression ? { plotExpression } : {}),
    };
  }
  function imageHistoryState() {
    return state.images.map(imageHistoryRecord);
  }
  function storedImages() {
    return state.images.map(storedImageRecord);
  }
  function recordImagesBefore() {
    if (typeof recordDirtyHistoryBefore === "function") recordDirtyHistoryBefore();
    if (!state.imageHistoryBefore) state.imageHistoryBefore = imageHistoryState();
  }
  // A write to a style-sheet rule restyles everything it matches even when the value is the same, and the two layer-order
  // functions run on every pen-down: they write only a value that changed.
  function syncCanvasObjectLayerOrder() {
    const widgetInFront = state.frontCanvasObjectKind === "widget",
      widgetStyle = runtimeElementStyle(widgetLayer, "widget-layer-stack"),
      imageMaterialStyle = runtimeElementStyle(imageMaterialLayer, "image-material-layer-stack"),
      imageStyle = runtimeElementStyle(placedContentLayer, "placed-content-layer-stack"),
      textEditorStyle = runtimeElementStyle(textEditorLayer, "text-editor-layer-stack");
    // Content can move in front of other content, but never above ink.
    // Ink follows every content carrier in DOM order at z-index 2; controls
    // stay in their separate overlay and maximized Widgets use the top layer.
    const front = widgetInFront ? "2" : "1", back = widgetInFront ? "1" : "2";
    if (widgetStyle && widgetStyle.zIndex !== front) widgetStyle.zIndex = front;
    if (imageMaterialStyle && imageMaterialStyle.zIndex !== back) imageMaterialStyle.zIndex = back;
    if (imageStyle && imageStyle.zIndex !== back) imageStyle.zIndex = back;
    if (textEditorStyle && textEditorStyle.getPropertyValue?.("--text-editor-layer-z") !== "3") textEditorStyle.setProperty("--text-editor-layer-z", "3");
    syncCanvasPlacedInputRegions();
  }
  function syncCanvasPlacedInputRegions() {
    // Painted objects have no DOM hit target. Block input to Widgets underneath
    // their visible rectangles without clipping or changing transparent artwork.
    const enabled = !state.viewMode && state.mode === "hand" && !state.spacePan && !state.interactingWidgetId,
      targets = enabled && visibleWidgets().length ? [
        ...(state.frontCanvasObjectKind === "widget" ? [] : visibleImages().map(item => ({key:`image:${item.id}`,box:imageBox(item)}))),
        ...visibleTextBoxes().map(item => ({key:`text:${item.id}`,box:textBoxBox(item)})),
      ] : [],
      keys = new Set(targets.map(target => target.key));
    for (const [key, element] of placedContentInputRegions) {
      if (keys.has(key)) continue;
      element.remove();
      placedContentInputRegions.delete(key);
    }
    if (!targets.length) {
      if (placedContentInputLayer) placedContentInputLayer.hidden = true;
      return;
    }
    if (!placedContentInputLayer) {
      placedContentInputLayer = document.createElement("div");
      placedContentInputLayer.className = "placed-content-input-layer";
      placedContentInputLayer.setAttribute("aria-hidden", "true");
      textContentLayer.after(placedContentInputLayer);
    }
    placedContentInputLayer.hidden = false;
    for (const {key,box} of targets) {
      let element = placedContentInputRegions.get(key);
      if (!element) {
        element = document.createElement("div");
        element.className = "placed-content-input-region";
        element.addEventListener("pointerdown", handleCanvasPointerDown);
        element.addEventListener("pointermove", event => {
          if (event.pointerType !== "touch") updateWidgetRefinePointer(clientPoint(event));
        });
        placedContentInputLayer.append(element);
        placedContentInputRegions.set(key, element);
      }
      const style = runtimeElementStyle(element, `placed-content-input-${key}`);
      if (!style) continue;
      style.left = `${state.panX + box.x * state.scale}px`;
      style.top = `${state.panY + box.y * state.scale}px`;
      style.width = `${box.w * state.scale}px`;
      style.height = `${box.h * state.scale}px`;
    }
  }
  function setCanvasObjectFrontKind(kind) {
    if (!["image", "widget", "text-box"].includes(kind)) return false;
    const frontChanged = state.frontCanvasObjectKind !== kind,
      placedChanged = ["image", "text-box"].includes(kind) && state.frontPlacedCanvasObjectKind !== kind;
    if (!frontChanged && !placedChanged) return false;
    state.frontCanvasObjectKind = kind;
    if (["image", "text-box"].includes(kind)) state.frontPlacedCanvasObjectKind = kind;
    syncCanvasObjectLayerOrder();
    return true;
  }
  function restoreCanvasObjectFrontKinds(frontKind, placedKind) {
    const nextPlacedKind = ["image", "text-box"].includes(placedKind) ? placedKind : "image",
      nextFrontKind = ["image", "widget", "text-box"].includes(frontKind) ? frontKind : nextPlacedKind,
      changed = state.frontCanvasObjectKind !== nextFrontKind || state.frontPlacedCanvasObjectKind !== nextPlacedKind;
    if (!changed) return false;
    state.frontCanvasObjectKind = nextFrontKind;
    state.frontPlacedCanvasObjectKind = nextPlacedKind;
    syncCanvasObjectLayerOrder();
    return true;
  }
  function setTextBoxStackIndex(item, nextIndex) {
    const currentIndex = state.textBoxes.indexOf(item);
    if (currentIndex < 0 || !Number.isInteger(nextIndex)) return false;
    nextIndex = Math.max(0, Math.min(state.textBoxes.length - 1, nextIndex));
    if (currentIndex === nextIndex) return false;
    state.textBoxes.splice(currentIndex, 1);
    state.textBoxes.splice(nextIndex, 0, item);
    return true;
  }
  function bringTextBoxToFront(item) {
    if (!item || !state.textBoxes.includes(item)) return false;
    const stackChanged = setTextBoxStackIndex(item, state.textBoxes.length - 1),
      layerChanged = setCanvasObjectFrontKind("text-box"),
      changed = stackChanged || layerChanged;
    if (changed) requestRender();
    return changed;
  }
  function setImageStackIndex(item, nextIndex) {
    const currentIndex = state.images.indexOf(item);
    if (currentIndex < 0 || !Number.isInteger(nextIndex)) return false;
    nextIndex = Math.max(0, Math.min(state.images.length - 1, nextIndex));
    if (currentIndex === nextIndex) return false;
    state.images.splice(currentIndex, 1);
    state.images.splice(nextIndex, 0, item);
    return true;
  }
  function bringImageToFront(item) {
    if (!item || !state.images.includes(item)) return false;
    const stackChanged = setImageStackIndex(item, state.images.length - 1),
      layerChanged = setCanvasObjectFrontKind("image"),
      changed = stackChanged || layerChanged;
    if (changed && state.imageEdit?.id === item.id) state.imageEdit.changed = true;
    if (changed) requestRender();
    return changed;
  }
  function restoreImages(items) {
    clearHandToolbarTargets("image");
    state.images = [];
    state.nextImageId = 1;
    state.selectedImageId = null;
    state.imageEdit = null;
    state.imageGesture = null;
    state.imageHandReturnMode = null;
    for (const item of Array.isArray(items) ? items.slice(0, MAX_VISIBLE_IMAGES) : []) {
      const record = imageRecord(item);
      if (!record || state.images.some((existing) => existing.id === record.id)) continue;
      const numbered = /^image-(\d+)$/.exec(record.id);
      if (numbered) state.nextImageId = Math.max(state.nextImageId, Number(numbered[1]) + 1);
      state.images.push(record);
    }
  }
  async function decodeStoredImage(item,execution=null) {
    if (!item || !(item.blob instanceof Blob)) return null;
    try {
      const image = await imageFromBlob(item.blob,execution);
      return imageRecord({ ...item, image });
    } catch {
      return null;
    }
  }
  async function decodeStoredImages(items) {
    return (await Promise.all((Array.isArray(items) ? items.slice(0, MAX_VISIBLE_IMAGES) : []).map(decodeStoredImage))).filter(Boolean);
  }
  function visibleImages(region = null) {
    return state.images.filter((item) => !region || intersection(imageBox(item), region));
  }
  function imageBounds(region = null) {
    let bounds = null;
    for (const item of visibleImages(region)) bounds = unionLocalBounds(bounds, region ? intersection(imageBox(item), region) : imageBox(item));
    return bounds;
  }
  function drawImagesToContext(context, region = null, withShadow = false) {
    for (const item of visibleImages(region)) {
      if (!withShadow) {
        context.drawImage(item.image, item.x, item.y, item.w, item.h);
        continue;
      }
      context.save();
      context.shadowColor = "rgba(15, 23, 42, .24)";
      context.shadowBlur = 18;
      context.shadowOffsetX = 0;
      context.shadowOffsetY = 7;
      context.drawImage(item.image, item.x, item.y, item.w, item.h);
      context.restore();
    }
  }
  function selectedImage() {
    return state.images.find((item) => item.id === state.selectedImageId) || null;
  }
  function enterManualImageHandMode() {
    if (state.mode !== "select" && state.imageHandReturnMode === null) state.imageHandReturnMode = state.mode;
    if (state.mode !== "select") setCanvasMode("select", {
      preserveSelection:true,
      skipDraftFinalize:true,
      preserveWidgetRefinement:true,
    });
  }
  function finishManualImageHandMode() {
    const returnMode = state.imageHandReturnMode;
    state.imageHandReturnMode = null;
    if (returnMode && state.mode === "select") setCanvasMode(returnMode, {
      preserveSelection:true,
      skipDraftFinalize:true,
      preserveWidgetRefinement:true,
    });
  }
  function handToolbarKey(kind, id) {
    return `${kind}:${id}`;
  }
  function handToolbarRecord(target = state.handToolbarActiveKey) {
    if (typeof target === "string") return state.handToolbarTargets.get(target) || null;
    if (target?.handToolbarKey) return state.handToolbarTargets.get(target.handToolbarKey) || null;
    if (target?.kind && target?.id) return state.handToolbarTargets.get(handToolbarKey(target.kind, target.id)) || null;
    return null;
  }
  function handToolbarObject(target = state.handToolbarActiveKey) {
    const record = handToolbarRecord(target) || target;
    if (!record) return null;
    if (record.kind === "widget") return state.widgets.find((item) => item.id === record.id) || null;
    if (record.kind === "image") return state.images.find((item) => item.id === record.id) || null;
    if (record.kind === "animation") return state.animations.find((item) => item.id === record.id) || null;
    if (record.kind === "text-box") return state.textBoxes.find((item) => item.id === record.id) || null;
    return null;
  }
  function handToolbarEditMatches(record) {
    return Boolean(record && (record.kind === "widget" && state.widgetEdit?.id === record.id
      || record.kind === "image" && state.imageEdit?.id === record.id
      || record.kind === "animation" && state.animationEdit?.id === record.id));
  }
  function finishHandToolbarEdit(record) {
    if (!handToolbarEditMatches(record)) return false;
    if (record.kind === "widget") return acceptWidgetEdit();
    if (record.kind === "image") return acceptImageEdit({ restoreMode:false });
    return acceptAnimationEdit();
  }
  function handToolbarHasActiveOperation(record) {
    return [...(record?.holds || [])].some((token) => token.startsWith("pointer:") || token.startsWith("operation:"));
  }
  function scheduleHandObjectToolbarTick() {
    clearTimeout(state.handToolbarTimer);
    state.handToolbarTimer = 0;
    let nextAt = Infinity;
    for (const record of state.handToolbarTargets.values()) {
      if (handToolbarHasActiveOperation(record)) continue;
      nextAt = Math.min(nextAt, record.hiding ? record.hideAt : record.expiresAt);
    }
    if (!Number.isFinite(nextAt)) return;
    state.handToolbarTimer = setTimeout(expireHandObjectToolbars, Math.max(0, nextAt - Date.now()));
  }
  function finishHandToolbarHide(key) {
    const record = state.handToolbarTargets.get(key);
    if (!record) return false;
    state.handToolbarTargets.delete(key);
    if (state.handToolbarActiveKey === key) state.handToolbarActiveKey = null;
    if (state.handHoverKey === key) state.handHoverKey = null;
    for (const [pointerId, focus] of state.handPointerFocusKeys) if (focus.key === key) state.handPointerFocusKeys.delete(pointerId);
    for (const [pointerId, operation] of state.handToolbarOperationPointers) if (operation.key === key) state.handToolbarOperationPointers.delete(pointerId);
    finishHandToolbarEdit(record);
    requestInteractionLayerRender();
    return true;
  }
