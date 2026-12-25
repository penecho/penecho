// Text on the Canvas: its picture, sharpness and history.
// Canvas tiles, widgets, animations, rendering, navigation, and text editing.
  const WIDGET_REFINE_PROXIMITY_PX = 24;
  const WIDGET_REFINE_HOVER_GRACE_MS = 5000;
  const WIDGET_REFINE_HINT_MS = 10000;
  const WIDGET_REFINE_CLICK_PULSE_MS = 900;
  const WIDGET_HEADER_HOVER_DELAY_MS = 160;
  const WIDGET_HEADER_LEAVE_MS = 900;
  const WIDGET_HEADER_HOVER_TOKEN = "widget-header-hover";
  const WIDGET_HEADER_MARKS_TOKEN = "widget-header-marks";
  const WIDGET_REFINE_PANEL_TOKEN = "widget-refine-panel";
  const HAND_OBJECT_TOOLBAR_VISIBLE_MS = 10000;
  const HAND_OBJECT_TOOLBAR_FADE_MS = 220;
  const HAND_WIDGET_GESTURE_RESET_TAP_PX = 8;
  // TEMP: Keep enabled only while visually validating dirty-region shrinking.
  const SHOW_DIRTY_MASK_DEBUG_BOUNDS = false;
  const objectChromeButtons = new Map();
  const widgetRefineTouchCandidates = new Map();
  const placedContentInputRegions = new Map();
  let placedContentInputLayer = null;
  let widgetRefineConfirmationElement = null;
  let widgetInteractionStatusElement = null;
  let canvasWidgetGestureResetTap = null;
  let viewerAutoFitWidgetId = null;
  let viewerAutoFitCanvas = false;
  let nextObjectChromeStyleId = 1;
  function normalizedWidgetSource(value) {
    return typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  }
  function widgetSourceMirrorsHtml(source, html) {
    const normalizedSource = normalizedWidgetSource(source);
    return Boolean(normalizedSource) && normalizedSource === normalizedWidgetSource(html);
  }
  function widgetUsesHtmlCopySource(widget) {
    return Boolean(widget && widget.widgetType !== "diagram_source" && widget.pluginId !== "image-search"
      && (!widget.copyText || widgetSourceMirrorsHtml(widget.copyText, widget.html)));
  }
  function widgetCopySource(widget) {
    if (!widget || widget.pluginId === "image-search") return "";
    if (widget.widgetType === "diagram_source") return widget.source || widget.copyText || "";
    return widgetUsesHtmlCopySource(widget) ? widget.html : widget.copyText || "";
  }
  function widgetCopySourceLabel(widget) {
    if (!widgetCopySource(widget)) return "";
    if (widgetUsesHtmlCopySource(widget)) return "Copy HTML";
    return widget.copyLabel || (widget.sourceFormat ? `Copy ${widget.sourceFormat}` : t("copyText"));
  }
  function tile(tx, ty, create = true) {
    const k = key(tx, ty);
    if (!tiles.has(k) && create) {
      const c = document.createElement("canvas");
      c.width = c.height = TILE;
      c.getContext("2d");
      tiles.set(k, c);
      state.inkBounds.set(k, null);
      if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(k);
    }
    return tiles.get(k);
  }
  function retainSharpOverlay(image, box) {
    if (!image || !box) return;
    const pixels = image.width * image.height;
    if (!Number.isFinite(pixels) || pixels <= 0 || pixels > MAX_SHARP_OVERLAY_ITEM_PIXELS) return;
    const overlay = { image, box: { ...box }, pixels };
    state.sharpOverlays.push(overlay);
    state.sharpOverlayPixels += pixels;
    while (state.sharpOverlayPixels > MAX_SHARP_OVERLAY_PIXELS && state.sharpOverlays.length > 1) {
      const removed = state.sharpOverlays.shift();
      state.sharpOverlayPixels -= removed.pixels;
    }
  }
  function clearSharpOverlays() {
    state.sharpOverlays = [];
    state.sharpOverlayPixels = 0;
  }
  function invalidateSharpOverlays(box) {
    if (!box || !state.sharpOverlays.length) return;
    state.sharpOverlays = state.sharpOverlays.filter((overlay) => {
      if (!intersection(overlay.box, box)) return true;
      state.sharpOverlayPixels -= overlay.pixels;
      return false;
    });
    state.sharpOverlayPixels = Math.max(0, state.sharpOverlayPixels);
  }
  function drawSharpOverlays(context, region = null) {
    for (const overlay of state.sharpOverlays) {
      if (region && !intersection(overlay.box, region)) continue;
      context.drawImage(overlay.image, overlay.box.x, overlay.box.y, overlay.box.w, overlay.box.h);
    }
  }

  function textBoxBox(item) {
    return { x:item.x, y:item.y, w:item.w, h:item.h };
  }
  function textImageContentInset(image) {
    const x = Number(image?.contentInsetX),
      y = Number(image?.contentInsetY);
    return {
      x:Number.isFinite(x) ? x : 2,
      y:Number.isFinite(y) ? y : 2,
    };
  }
  let canvasTextQualityGeneration = 0;
  function textRasterPixels(image) {
    const width = Number(image?.width), height = Number(image?.height);
    return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 ? width * height : 0;
  }
  function textImageRasterRatio(image) {
    const logicalWidth = Number(image?.logicalWidth), logicalHeight = Number(image?.logicalHeight),
      widthRatio = logicalWidth > 0 ? Number(image?.width) / logicalWidth : 0,
      heightRatio = logicalHeight > 0 ? Number(image?.height) / logicalHeight : 0;
    if (widthRatio > 0 && heightRatio > 0) return Math.min(widthRatio, heightRatio);
    return Math.max(widthRatio, heightRatio, 1);
  }
  function textRasterExtraPixels(item, image = item?.image) {
    const logicalWidth = Math.max(1, Number(image?.logicalWidth) || Number(item?.w) || 1),
      logicalHeight = Math.max(1, Number(image?.logicalHeight) || Number(item?.h) || 1);
    return Math.max(0, textRasterPixels(image) - logicalWidth * logicalHeight);
  }
  function desiredCanvasTextRasterRatio(scale = state.scale) {
    return Math.min(3, Math.max(1, (devicePixelRatio || 1) * Math.max(1, Number(scale) || 1)));
  }
  function textRasterRatioForBudget(item, targetRatio, remainingPixels) {
    const currentRatio = textImageRasterRatio(item?.image),
      currentPixels = textRasterPixels(item?.image),
      logicalPixels = Math.max(1, Number(item?.w) * Number(item?.h)),
      affordablePixels = Math.min(MAX_SHARP_OVERLAY_ITEM_PIXELS, currentPixels + Math.max(0, Number(remainingPixels) || 0)),
      affordableRatio = Math.sqrt(affordablePixels / logicalPixels);
    return Math.min(targetRatio, affordableRatio) > currentRatio * 1.05 ? Math.min(targetRatio, affordableRatio) : currentRatio;
  }
  function releaseTextRaster(image) {
    if (image?.tagName === "CANVAS") image.width = image.height = 1;
  }
  async function renderTextBoxImage(item, pixelRatio = desiredCanvasTextRasterRatio(), execution = null) {
    if(execution?.kind!=="mcp") {
    const fontFamily = normalizeTextBoxFontFamily(item.fontFamily),
      color = item.color || state.inkColor;
    try {
      return { image:await mixedTextImage(item.text, item.fontSize, color, item.maxWidth, 1.35, fontFamily, pixelRatio), mixedFallback:false };
    } catch {
      return { image:textImage(item.text, item.fontSize, color, item.maxWidth, 1.35, fontFamily, TEXT_INPUT_MAX_LENGTH, pixelRatio), mixedFallback:true };
    }
      }

    const fontFamily=normalizeTextBoxFontFamily(item.fontFamily),color=item.color||state.inkColor;
    const pending=renderTextBoxImage.pending||(renderTextBoxImage.pending=new Set());
    let timer,abandoned=false;
    try {
      if(pending.size>=8)throw Error("Previous MCP text rasters are still finishing");
      const operation=Promise.resolve().then(()=>mixedTextImage(item.text,item.fontSize,color,item.maxWidth,1.35,fontFamily,pixelRatio));
      pending.add(operation);
      operation.then(image=>{pending.delete(operation);if(abandoned)releaseTextRaster(image);},()=>pending.delete(operation));
      const image=await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Text rendering timed out")),8_000);})]);
      return {image,mixedFallback:false};
    } catch {
      abandoned=true;
      return {image:textImage(item.text,item.fontSize,color,item.maxWidth,1.35,fontFamily,TEXT_INPUT_MAX_LENGTH,pixelRatio),mixedFallback:true};
    } finally {clearTimeout(timer);}
  }

  async function refreshVisibleTextBoxQuality() {
    const generation = ++canvasTextQualityGeneration;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (generation !== canvasTextQualityGeneration || view.classList.contains("canvas-navigation-previewing")) return false;
    const targetRatio = desiredCanvasTextRasterRatio(),
      visible = canvasRenderRegion().visible,
      candidates = visible.w > 0 && visible.h > 0 ? visibleTextBoxes(visible) : [],
      retainedExtraPixels = state.textBoxes.reduce((sum, item) => sum + textRasterExtraPixels(item), 0);
    let remainingPixels = Math.max(0, MAX_SHARP_OVERLAY_PIXELS - state.sharpOverlayPixels - retainedExtraPixels),
      changed = false;
    for (const item of candidates) {
      if (generation !== canvasTextQualityGeneration) return false;
      const currentImage = item.image,
        requestedRatio = textRasterRatioForBudget(item, targetRatio, remainingPixels);
      if (requestedRatio <= textImageRasterRatio(currentImage) * 1.05) continue;
      let rendered;
      try { rendered = await renderTextBoxImage(item, requestedRatio); }
      catch { continue; }
      const image = rendered.image,
        renderedRatio = textImageRasterRatio(image),
        renderedPixels = textRasterPixels(image),
        additionalPixels = Math.max(0, textRasterExtraPixels(item, image) - textRasterExtraPixels(item, currentImage));
      if (generation !== canvasTextQualityGeneration || !state.textBoxes.includes(item) || item.image !== currentImage
        || renderedRatio <= textImageRasterRatio(currentImage) * 1.05 || renderedPixels > MAX_SHARP_OVERLAY_ITEM_PIXELS
        || additionalPixels > remainingPixels) {
        releaseTextRaster(image);
        if (generation !== canvasTextQualityGeneration) return false;
        continue;
      }
      item.image = image;
      remainingPixels -= additionalPixels;
      changed = true;
    }
    if (generation !== canvasTextQualityGeneration || !changed) return false;
    renderTextContentLayer(canvasRenderRegion().visible);
    return true;
  }
  function textBoxHistoryRecord(item) {
    return {
      id:item.id,
      x:item.x,
      y:item.y,
      w:item.w,
      h:item.h,
      maxWidth:item.maxWidth,
      fontSize:item.fontSize,
      fontFamily:item.fontFamily,
      color:item.color,
      text:item.text,
      image:item.image,
    };
  }
  function storedTextBoxes() {
    return state.textBoxes.map(({ image, ...item }) => ({ ...item }));
  }
  function textBoxHistoryState() {
    return state.textBoxes.map(textBoxHistoryRecord);
  }
  function recordTextBoxesBefore() {
    if (typeof recordDirtyHistoryBefore === "function") recordDirtyHistoryBefore();
    if (!state.textBoxHistoryBefore) state.textBoxHistoryBefore = textBoxHistoryState();
  }
  function visibleTextBoxes(region = null) {
    return state.textBoxes.filter((item) => item.id !== state.selectedTextBoxId && (!region || intersection(textBoxBox(item), region)));
  }
  function textBoxBounds(region = null) {
    let bounds = null;
    for (const item of visibleTextBoxes(region)) bounds = unionLocalBounds(bounds, region ? intersection(textBoxBox(item), region) : textBoxBox(item));
    return bounds;
  }
  function drawTextBoxesToContext(context, region = null) {
    for (const item of visibleTextBoxes(region)) context.drawImage(item.image, item.x, item.y, item.w, item.h);
  }
  function textBoxAtPoint(point) {
    for (let index = state.textBoxes.length - 1; index >= 0; index--) {
      const item = state.textBoxes[index],
        box = textBoxBox(item);
      if (point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return item;
    }
    return null;
  }
  async function fittedTextBoxContent(text, fontSize, color, maxWidth, fontFamily = TEXT_EDITOR_FONT_FAMILY, pixelRatio = desiredCanvasTextRasterRatio(), execution = null) {
    fontFamily = normalizeTextBoxFontFamily(fontFamily);
    const render = async () => {
      return renderTextBoxImage({ text, fontSize, color, maxWidth, fontFamily }, pixelRatio, execution);
    };
    maxWidth = Math.min(SIZE, Math.max(fontSize * 3, maxWidth));
    let result = await render(),
      width = result.image.logicalWidth || result.image.width,
      height = result.image.logicalHeight || result.image.height;
    for (let attempt = 0; attempt < 3 && (width > SIZE || height > SIZE); attempt++) {
      const scale = Math.min(SIZE / width, SIZE / height) * 0.995;
      fontSize = Math.max(1, fontSize * scale);
      maxWidth = Math.min(SIZE, Math.max(fontSize * 3, maxWidth * scale));
      result = await render();
      width = result.image.logicalWidth || result.image.width;
      height = result.image.logicalHeight || result.image.height;
    }
    return {
      ...result,
      fontFamily,
      fontSize,
      maxWidth,
      width:Math.min(SIZE, width),
      height:Math.min(SIZE, height),
    };
  }
  async function renderedTextBoxRecord(item, pixelRatio = desiredCanvasTextRasterRatio(), execution = null) {
    if (!item || typeof item !== "object" || typeof item.text !== "string" || !item.text.trim() || item.text.length > TEXT_INPUT_MAX_LENGTH) return null;
    const x = Number(item.x),
      y = Number(item.y),
      fontSize = Number(item.fontSize),
      maxWidth = Number(item.maxWidth);
    if (![x, y, fontSize, maxWidth].every(Number.isFinite) || x < 0 || y < 0 || fontSize < 1 || fontSize > 2000 || maxWidth < fontSize * 3 || maxWidth > SIZE) return null;
    const color = item.color || state.inkColor,
      fitted = await fittedTextBoxContent(item.text, fontSize, color, maxWidth, item.fontFamily, pixelRatio, execution),
      width = fitted.width,
      height = fitted.height,
      fittedX = Math.max(0, Math.min(SIZE - width, x)),
      fittedY = Math.max(0, Math.min(SIZE - height, y));
    if (width <= 0 || height <= 0) return null;
    return {
      id:typeof item.id === "string" && /^text-box-\d+$/.test(item.id) ? item.id : `text-box-${execution?.kind==="mcp" ? execution.nextTextBoxId++ : state.nextTextBoxId++}`,
      x:fittedX,
      y:fittedY,
      w:width,
      h:height,
      maxWidth:fitted.maxWidth,
      fontSize:fitted.fontSize,
      fontFamily:fitted.fontFamily,
      color:typeof item.color === "string" ? item.color : color,
      text:item.text,
      image:fitted.image,
    };
  }
  async function mcpPrepareTextBoxes(items,execution) {
    const prepared=[];execution.nextTextBoxId=1;
    try {
      for(const item of Array.isArray(items)?items.slice(0,MAX_VISIBLE_TEXT_BOXES):[]) {
        canvasAgentAssertToolExecution(execution);
        let record;
        try {
          record=item?.image&&textImageRasterRatio(item.image)>=1/1.05?textBoxHistoryRecord(item):await renderedTextBoxRecord(item,1,execution);
        }catch(error){canvasAgentAssertToolExecution(execution);continue;}
        if(!record)continue;
        try {canvasAgentAssertToolExecution(execution);}catch(error){if(record.image!==item?.image)releaseTextRaster(record.image);throw error;}
        if([item.x,item.y,item.w,item.h].every(Number.isFinite)&&item.x>=0&&item.y>=0&&item.w>0&&item.h>0&&item.x+item.w<=SIZE&&item.y+item.h<=SIZE)Object.assign(record,{x:item.x,y:item.y,w:item.w,h:item.h});
        if(prepared.some(existing=>existing.id===record.id))continue;
        const numbered=/^text-box-(\d+)$/.exec(record.id);
        if(numbered)execution.nextTextBoxId=Math.max(execution.nextTextBoxId,Number(numbered[1])+1);
        prepared.push(record);
      }
      return prepared;
    }catch(error){for(const item of prepared)if(!items.some(original=>original.image===item.image))releaseTextRaster(item.image);throw error;}
  }
  async function restoreTextBoxes(items, pixelRatio = 1, isCurrent = () => true) {
    if (!isCurrent()) return false;
    canvasTextQualityGeneration++;
    clearHandToolbarTargets("text-box");
    clearTextEditors();
    // List ownership is independent of background raster quality refreshes.
    const restored = [];
    state.textBoxes = restored;
    state.nextTextBoxId = 1;
    state.selectedTextBoxId = null;
    for (const item of Array.isArray(items) ? items.slice(0, MAX_VISIBLE_TEXT_BOXES) : []) {
      let record = null;
      try {
        if (item?.image && textImageRasterRatio(item.image) >= pixelRatio / 1.05) record = textBoxHistoryRecord(item);
        else {
          // Allocate an identity only when this restore commits to its own list.
          const id = typeof item?.id === "string" && /^text-box-\d+$/.test(item.id) ? item.id : `text-box-${state.nextTextBoxId}`;
          record = await renderedTextBoxRecord({ ...item, id }, pixelRatio);
          // Raster dimensions describe typography; the saved frame describes
          // world placement. Rehydrating pixels must not reset their mapping.
          if(record&&[item.x,item.y,item.w,item.h].every(Number.isFinite)&&item.x>=0&&item.y>=0&&item.w>0&&item.h>0&&item.x+item.w<=SIZE&&item.y+item.h<=SIZE)
            Object.assign(record,{x:item.x,y:item.y,w:item.w,h:item.h});
        }
      } catch {
        if (state.textBoxes !== restored || !isCurrent()) return false;
        // One invalid or unsupported text box must not make an otherwise valid
        // saved Canvas impossible to restore.
        continue;
      }
      if (state.textBoxes !== restored || !isCurrent()) {
        if (record?.image && record.image !== item?.image) releaseTextRaster(record.image);
        return false;
      }
      if (!record || state.textBoxes.some((existing) => existing.id === record.id)) continue;
      const numbered = /^text-box-(\d+)$/.exec(record.id);
      if (numbered) state.nextTextBoxId = Math.max(state.nextTextBoxId, Number(numbered[1]) + 1);
      state.textBoxes.push(record);
    }
    positionTextEditors();
    requestRender();
    void refreshVisibleTextBoxQuality();
    return true;
  }

  function imageBox(item) {
    return { x:item.x, y:item.y, w:item.w, h:item.h };
  }
  function imageLayout(item) {
    return imageBox(item);
  }
