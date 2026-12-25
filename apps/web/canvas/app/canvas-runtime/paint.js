// Painting text, pictures and ink.
  function renderTextContentLayer(region = null) {
    if (!state.textBoxes.length) {
      textContentLayer.width = textContentLayer.height = 1;
      return;
    }
    const d = devicePixelRatio || 1,
      metrics = canvasViewportMetrics(),
      r = { width:metrics.width, height:metrics.height },
      visible = region || {
        x:Math.max(0, -state.panX / state.scale),
        y:Math.max(0, -state.panY / state.scale),
        w:Math.min(SIZE, (r.width - state.panX) / state.scale) - Math.max(0, -state.panX / state.scale),
        h:Math.min(SIZE, (r.height - state.panY) / state.scale) - Math.max(0, -state.panY / state.scale),
      };
    const width = Math.max(1, Math.round(r.width * d)), height = Math.max(1, Math.round(r.height * d));
    if (textContentLayer.width !== width) textContentLayer.width = width;
    if (textContentLayer.height !== height) textContentLayer.height = height;
    textContentCtx.setTransform(d, 0, 0, d, 0, 0);
    textContentCtx.clearRect(0, 0, r.width, r.height);
    if (visible.w <= 0 || visible.h <= 0) return;
    textContentCtx.save();
    textContentCtx.translate(state.panX, state.panY);
    textContentCtx.scale(state.scale, state.scale);
    textContentCtx.beginPath();
    textContentCtx.rect(0, 0, SIZE, SIZE);
    textContentCtx.clip();
    drawTextBoxesToContext(textContentCtx, visible);
    textContentCtx.restore();
  }
  function renderPlacedContentLayer(region = null) {
    syncCanvasPlacedInputRegions();
    renderTextContentLayer(region);
    const d = devicePixelRatio || 1,
      metrics = canvasViewportMetrics(),
      r = { width:metrics.width, height:metrics.height },
      visible = region || {
        x:Math.max(0, -state.panX / state.scale),
        y:Math.max(0, -state.panY / state.scale),
        w:Math.min(SIZE, (r.width - state.panX) / state.scale) - Math.max(0, -state.panX / state.scale),
        h:Math.min(SIZE, (r.height - state.panY) / state.scale) - Math.max(0, -state.panY / state.scale),
      };
    placedContentCtx.setTransform(d, 0, 0, d, 0, 0);
    placedContentCtx.clearRect(0, 0, r.width, r.height);
    if (visible.w <= 0 || visible.h <= 0) return;
    placedContentCtx.save();
    placedContentCtx.translate(state.panX, state.panY);
    placedContentCtx.scale(state.scale, state.scale);
    placedContentCtx.beginPath();
    placedContentCtx.rect(0, 0, SIZE, SIZE);
    placedContentCtx.clip();
    drawPlacedCanvasObjectsToContext(placedContentCtx, visible, state.widgetShadowEnabled);
    placedContentCtx.restore();
  }
  function drawPlacedCanvasObjectsToContext(context, region = null, withShadow = false) {
    // Text has its own foreground surface so the live eraser cannot remove it.
    drawImagesToContext(context, region, withShadow);
  }
  function renderInkLayer(region = null) {
    const d = devicePixelRatio || 1,
      metrics = canvasViewportMetrics(),
      r = { width:metrics.width, height:metrics.height },
      visible = region || {
        x:Math.max(0, -state.panX / state.scale),
        y:Math.max(0, -state.panY / state.scale),
        w:Math.min(SIZE, (r.width - state.panX) / state.scale) - Math.max(0, -state.panX / state.scale),
        h:Math.min(SIZE, (r.height - state.panY) / state.scale) - Math.max(0, -state.panY / state.scale),
      };
    inkCtx.setTransform(d, 0, 0, d, 0, 0);
    inkCtx.clearRect(0, 0, r.width, r.height);
    if (visible.w <= 0 || visible.h <= 0) return;
    inkCtx.save();
    inkCtx.translate(state.panX, state.panY);
    inkCtx.scale(state.scale, state.scale);
    inkCtx.beginPath();
    inkCtx.rect(0, 0, SIZE, SIZE);
    inkCtx.clip();
    forTiles(visible.x, visible.y, visible.w, visible.h, (canvas, tx, ty) => inkCtx.drawImage(canvas, tx * TILE, ty * TILE), false);
    drawSharpOverlays(inkCtx, visible);
    inkCtx.restore();
  }
  function clearLiveInkLayer() {
    liveInkCtx.setTransform(1, 0, 0, 1, 0, 0);
    liveInkCtx.clearRect(0, 0, liveInkLayer.width, liveInkLayer.height);
  }
  let liveInkPaintBatch = null;
  function beginLiveInkPaint(drawing) {
    if (!drawing || liveInkPaintBatch) return;
    const context = drawing.erase ? inkCtx : liveInkCtx,
      d = devicePixelRatio || 1;
    context.save();
    context.setTransform(d, 0, 0, d, 0, 0);
    context.translate(state.panX, state.panY);
    context.scale(state.scale, state.scale);
    context.globalCompositeOperation = drawing.erase ? "destination-out" : "source-over";
    context.strokeStyle = drawing.color;
    context.lineCap = context.lineJoin = "round";
    liveInkPaintBatch = { context, erase:Boolean(drawing.erase), color:drawing.color, open:false, width:-1, lastX:NaN, lastY:NaN };
  }
  function flushLiveInkPaintBatch() {
    if (!liveInkPaintBatch?.open) return;
    liveInkPaintBatch.context.stroke();
    liveInkPaintBatch.open = false;
  }
  function endLiveInkPaint() {
    if (!liveInkPaintBatch) return;
    flushLiveInkPaintBatch();
    liveInkPaintBatch.context.restore();
    liveInkPaintBatch = null;
  }
  function paintInkDisplaySegment(context, a, b, erase, size, color = state.inkColor) {
    if (!valid(a) || !valid(b)) return false;
    const pad = size * 0.6 + 1,
      needsClip = a.x < pad || a.y < pad || b.x < pad || b.y < pad
        || a.x > SIZE - pad || a.y > SIZE - pad || b.x > SIZE - pad || b.y > SIZE - pad;
    if (liveInkPaintBatch && liveInkPaintBatch.context === context && !needsClip
        && liveInkPaintBatch.erase === Boolean(erase) && liveInkPaintBatch.color === color) {
      if (liveInkPaintBatch.open && Math.abs(size - liveInkPaintBatch.width) < 0.08
          && liveInkPaintBatch.lastX === a.x && liveInkPaintBatch.lastY === a.y) {
        context.lineTo(b.x, b.y);
      } else {
        flushLiveInkPaintBatch();
        context.lineWidth = size;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        liveInkPaintBatch.open = true;
        liveInkPaintBatch.width = size;
      }
      liveInkPaintBatch.lastX = b.x;
      liveInkPaintBatch.lastY = b.y;
      return true;
    }
    if (liveInkPaintBatch && liveInkPaintBatch.context === context) flushLiveInkPaintBatch();
    const d = devicePixelRatio || 1;
    context.save();
    context.setTransform(d, 0, 0, d, 0, 0);
    context.translate(state.panX, state.panY);
    context.scale(state.scale, state.scale);
    if (needsClip) {
      context.beginPath();
      context.rect(0, 0, SIZE, SIZE);
      context.clip();
    }
    context.globalCompositeOperation = erase ? "destination-out" : "source-over";
    context.strokeStyle = color;
    context.lineWidth = size;
    context.lineCap = context.lineJoin = "round";
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
    context.restore();
    return true;
  }
  function paintInkDisplayQuad(context, a, cp, b, erase, size, color = state.inkColor) {
    if (!valid(a) || !valid(cp) || !valid(b)) return false;
    const pad = size * 0.6 + 1,
      needsClip = a.x < pad || a.y < pad || cp.x < pad || cp.y < pad || b.x < pad || b.y < pad
        || a.x > SIZE - pad || a.y > SIZE - pad || cp.x > SIZE - pad || cp.y > SIZE - pad || b.x > SIZE - pad || b.y > SIZE - pad;
    if (liveInkPaintBatch && liveInkPaintBatch.context === context && !needsClip
        && liveInkPaintBatch.erase === Boolean(erase) && liveInkPaintBatch.color === color) {
      if (liveInkPaintBatch.open && Math.abs(size - liveInkPaintBatch.width) < 0.08
          && liveInkPaintBatch.lastX === a.x && liveInkPaintBatch.lastY === a.y) {
        context.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
      } else {
        flushLiveInkPaintBatch();
        context.lineWidth = size;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
        liveInkPaintBatch.open = true;
        liveInkPaintBatch.width = size;
      }
      liveInkPaintBatch.lastX = b.x;
      liveInkPaintBatch.lastY = b.y;
      return true;
    }
    if (liveInkPaintBatch && liveInkPaintBatch.context === context) flushLiveInkPaintBatch();
    const d = devicePixelRatio || 1;
    context.save();
    context.setTransform(d, 0, 0, d, 0, 0);
    context.translate(state.panX, state.panY);
    context.scale(state.scale, state.scale);
    if (needsClip) {
      context.beginPath();
      context.rect(0, 0, SIZE, SIZE);
      context.clip();
    }
    context.globalCompositeOperation = erase ? "destination-out" : "source-over";
    context.strokeStyle = color;
    context.lineWidth = size;
    context.lineCap = context.lineJoin = "round";
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
    context.stroke();
    context.restore();
    return true;
  }
  function liveInkMidpoint(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  const LIVE_INK_COMMIT_SAMPLE_BATCH = 16;
  let committedInkRenderFrame = 0;
  let fastBlitLiveInkToInk = false;
  function appendLiveInkSample(drawing, point, size) {
    const sample = { point:{ x:point.x, y:point.y }, size },
      samples = drawing.samples,
      displayContext = drawing.erase ? inkCtx : liveInkCtx;
    samples.push(sample);
    const n = samples.length;
    let painted = false;
    if (n === 1) {
      painted = paintInkDisplaySegment(
        displayContext,
        sample.point,
        { x:sample.point.x + 0.01, y:sample.point.y + 0.01 },
        drawing.erase,
        size,
        drawing.color,
      );
    } else if (n === 2) {
      const p0 = samples[0].point,
        m0 = liveInkMidpoint(p0, sample.point);
      painted = paintInkDisplaySegment(displayContext, p0, m0, drawing.erase, size, drawing.color);
    } else {
      const pPrev = samples[n - 3].point,
        pCtrl = samples[n - 2].point,
        mPrev = liveInkMidpoint(pPrev, pCtrl),
        mCurr = liveInkMidpoint(pCtrl, sample.point);
      painted = paintInkDisplayQuad(displayContext, mPrev, pCtrl, mCurr, drawing.erase, samples[n - 2].size, drawing.color);
    }
    if (painted && !drawing.erase) liveInkNeedsWarmup = false;
  }
  function finishLiveInkTail(drawing) {
    const samples = drawing?.samples;
    if (!samples || samples.length < 2) return;
    const prev = samples[samples.length - 2],
      last = samples[samples.length - 1],
      mLast = liveInkMidpoint(prev.point, last.point);
    paintInkDisplaySegment(drawing.erase ? inkCtx : liveInkCtx, mLast, last.point, drawing.erase, last.size, drawing.color);
  }
  function renderLiveInkDrawing(drawing) {
    clearLiveInkLayer();
    if (!drawing || !drawing.samples?.length) return;
    if (drawing.erase) renderInkLayer();
    const displayContext = drawing.erase ? inkCtx : liveInkCtx,
      samples = drawing.samples,
      first = samples[0];
    beginLiveInkPaint(drawing);
    try {
      paintInkDisplaySegment(displayContext, first.point, { x:first.point.x + 0.01, y:first.point.y + 0.01 }, drawing.erase, first.size, drawing.color);
      if (samples.length >= 2) {
        let prevMid = liveInkMidpoint(samples[0].point, samples[1].point);
        paintInkDisplaySegment(displayContext, samples[0].point, prevMid, drawing.erase, samples[1].size, drawing.color);
        for (let i = 2; i < samples.length; i++) {
          const ctrl = samples[i - 1],
            nextMid = liveInkMidpoint(ctrl.point, samples[i].point);
          paintInkDisplayQuad(displayContext, prevMid, ctrl.point, nextMid, drawing.erase, ctrl.size, drawing.color);
          prevMid = nextMid;
        }
      }
    } finally {
      endLiveInkPaint();
    }
    if (!drawing.erase) liveInkNeedsWarmup = false;
  }
  function commitLiveInkDrawingProgress(drawing, force = false) {
    if (!drawing?.samples?.length) return false;
    // Defer CPU/tile commits until pointerup so mid-drag mouse/pen input stays
    // exclusively on #liveInkLayer without cloneCanvas/dirty-mask stalls.
    if (!force) return false;
    const samples = drawing.samples;
    let committed = Math.max(0, Number(drawing.committedSamples) || 0);
    if (!committed) {
      const first = samples[0];
      dot(first.point, drawing.erase, first.size, true, drawing.color);
      committed = 1;
    }
    if (samples.length >= 2) {
      if (committed <= 1) {
        const m0 = liveInkMidpoint(samples[0].point, samples[1].point);
        stroke(samples[0].point, m0, drawing.erase, samples[1].size, true, drawing.color);
        committed = 2;
      }
      for (let i = committed; i < samples.length; i++) {
        const prev = samples[i - 2].point,
          ctrl = samples[i - 1],
          curr = samples[i].point,
          mPrev = liveInkMidpoint(prev, ctrl.point),
          mCurr = liveInkMidpoint(ctrl.point, curr);
        strokeQuad(mPrev, ctrl.point, mCurr, drawing.erase, ctrl.size, true, drawing.color);
      }
      const lastPrev = samples[samples.length - 2].point,
        last = samples[samples.length - 1],
        mLast = liveInkMidpoint(lastPrev, last.point);
      stroke(mLast, last.point, drawing.erase, last.size, true, drawing.color);
    }
    drawing.committedSamples = samples.length;
    return true;
  }
  function requestCommittedInkRender() {
    if (committedInkRenderFrame) return;
    committedInkRenderFrame = requestAnimationFrame(() => {
      committedInkRenderFrame = 0;
      const canFastBlit = fastBlitLiveInkToInk && !state.drawing && !(state.sharpOverlays?.size > 0)
        && liveInkLayer.width > 0 && liveInkLayer.width === inkLayer.width && liveInkLayer.height === inkLayer.height;
      fastBlitLiveInkToInk = false;
      if (canFastBlit) {
        inkCtx.save();
        inkCtx.setTransform(1, 0, 0, 1, 0, 0);
        inkCtx.globalCompositeOperation = "source-over";
        inkCtx.drawImage(liveInkLayer, 0, 0);
        inkCtx.restore();
        clearLiveInkLayer();
      } else {
        renderInkLayer();
        if (state.drawing?.samples?.length) renderLiveInkDrawing(state.drawing);
        else clearLiveInkLayer();
      }
      scheduleLiveInkLayerWarmup();
    });
  }
  function commitLiveInkDrawing(drawing) {
    finishLiveInkTail(drawing);
    if (!commitLiveInkDrawingProgress(drawing, true)) return false;
    fastBlitLiveInkToInk = Boolean(!drawing.erase && !committedInkRenderFrame);
    requestCommittedInkRender();
    return true;
  }
  const COORDINATES_UPDATE_INTERVAL_MS = 200;
  let coordinatesUpdateFrame = 0;
  let coordinatesUpdatePending = false;
  let coordinatesUpdatePoint = null;
  let coordinatesLastUpdatedAt = -COORDINATES_UPDATE_INTERVAL_MS;
  function updateCoordinates(point = null) {
    const { width, height } = canvasViewportMetrics(),
      x = point ? point.x : (width / 2 - state.panX) / state.scale,
      y = point ? point.y : (height / 2 - state.panY) / state.scale,
      text = `x ${Math.round(x)} · y ${Math.round(y)} · ${Math.round(state.scale * 100)}%`;
    if (coords.textContent !== text) coords.textContent = text;
    const zoomText = `${Math.round(state.scale * 100)}%`;
    if (canvasZoomLevel && canvasZoomLevel.textContent !== zoomText) canvasZoomLevel.textContent = zoomText;
    window.projectLinesViewChanged?.();
  }
  function requestCoordinatesUpdate(point = null) {
    coordinatesUpdatePending = true;
    coordinatesUpdatePoint = point;
    if (coordinatesUpdateFrame) return;
    coordinatesUpdateFrame = requestAnimationFrame((now) => {
      coordinatesUpdateFrame = 0;
      if (!coordinatesUpdatePending || now - coordinatesLastUpdatedAt < COORDINATES_UPDATE_INTERVAL_MS) return;
      const pendingPoint = coordinatesUpdatePoint;
      coordinatesUpdatePending = false;
      coordinatesUpdatePoint = null;
      coordinatesLastUpdatedAt = now;
      updateCoordinates(pendingPoint);
    });
  }
  function flushCoordinatesUpdate() {
    if (coordinatesUpdateFrame) cancelAnimationFrame(coordinatesUpdateFrame);
    coordinatesUpdateFrame = 0;
    const pendingPoint = coordinatesUpdatePending ? coordinatesUpdatePoint : null;
    coordinatesUpdatePending = false;
    coordinatesUpdatePoint = null;
    coordinatesLastUpdatedAt = performance.now();
    updateCoordinates(pendingPoint);
  }
  function drawCanvasLineGrid(context, region, renderScale) {
    if (!region || region.w <= 0 || region.h <= 0) return;
    const scale = Math.max(0.03, Number(renderScale) || 1),
      baseStep = state.gridStyle === "lines" ? 250 : 48,
      step = baseStep * Math.pow(2, Math.max(0, Math.ceil(Math.log2(16 / (baseStep * scale))))),
      right = region.x + region.w,
      bottom = region.y + region.h;
    context.save();
    if (state.gridStyle !== "lines") {
      const radius = 1.125 / scale;
      context.fillStyle = state.paint.paperGrid;
      context.beginPath();
      for (let x = Math.floor(region.x / step) * step; x <= right; x += step) {
        for (let y = Math.floor(region.y / step) * step; y <= bottom; y += step) {
          context.moveTo(x + radius, y);
          context.arc(x, y, radius, 0, Math.PI * 2);
        }
      }
      context.fill(); context.restore(); return;
    }
    context.strokeStyle = state.paint.paperGrid;
    context.globalAlpha *= 0.65;
    context.lineWidth = 1 / scale;
    context.beginPath();
    for (let x = Math.floor(region.x / step) * step; x <= right; x += step) {
      context.moveTo(x, region.y);
      context.lineTo(x, bottom);
    }
    for (let y = Math.floor(region.y / step) * step; y <= bottom; y += step) {
      context.moveTo(region.x, y);
      context.lineTo(right, y);
    }
    context.stroke();
    context.restore();
  }
  function canvasRenderRegion() {
    const metrics = canvasViewportMetrics(),
      r = { width:metrics.width, height:metrics.height },
      l = Math.max(0, -state.panX / state.scale),
      t = Math.max(0, -state.panY / state.scale),
      rr = Math.min(SIZE, (r.width - state.panX) / state.scale),
      b = Math.min(SIZE, (r.height - state.panY) / state.scale);
    return { r, visible:{ x:l, y:t, w:rr - l, h:b - t } };
  }
  function renderCanvasBackground() {
    const d = devicePixelRatio || 1,
      { r, visible } = canvasRenderRegion();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    ctx.fillStyle = state.paint.outside;
    ctx.fillRect(0, 0, r.width, r.height);
    ctx.save();
    ctx.translate(state.panX, state.panY);
    ctx.scale(state.scale, state.scale);
    ctx.fillStyle = state.paint.paper;
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, SIZE, SIZE);
    ctx.clip();
    if (state.gridVisible) drawCanvasLineGrid(ctx, visible, state.scale);
    ctx.restore();
    ctx.strokeStyle = state.paint.border;
    ctx.lineWidth = 2 / state.scale;
    ctx.strokeRect(0, 0, SIZE, SIZE);
    ctx.restore();
  }
  function renderCanvasContent() {
    resetCanvasNavigationPreview();
    const { visible } = canvasRenderRegion();
    renderPlacedContentLayer(visible);
    renderInkLayer(visible);
    renderInteractionLayer();
    positionWidgets();
    positionTextEditors();
    updateSelectionToolbar();
  }
  const canvasRenderTiming = (() => {
    let enabled = false;
    try { enabled = new URLSearchParams(location.search).get("renderTiming") === "1"; } catch {}
    const records = [];
    if (enabled) globalThis.__PENECHO_RENDER_TIMINGS__ = records;
    return { enabled, records, limit:300 };
  })();
  function canvasRenderTimedStage(record, name, work) {
    const startedAt = performance.now();
    const result = work();
    record[name] = performance.now() - startedAt;
    return result;
  }
  function renderCanvasContentTimed(record) {
    canvasRenderTimedStage(record, "resetPreviewMs", resetCanvasNavigationPreview);
    const { visible } = canvasRenderTimedStage(record, "regionMs", canvasRenderRegion);
    canvasRenderTimedStage(record, "placedContentMs", () => renderPlacedContentLayer(visible));
    canvasRenderTimedStage(record, "inkMs", () => renderInkLayer(visible));
    canvasRenderTimedStage(record, "interactionMs", renderInteractionLayer);
    canvasRenderTimedStage(record, "widgetsMs", positionWidgets);
    canvasRenderTimedStage(record, "textEditorsMs", positionTextEditors);
    canvasRenderTimedStage(record, "selectionToolbarMs", updateSelectionToolbar);
  }
  function render() {
    updateHistoryButtons();
    if (!canvasRenderTiming.enabled) {
      renderCanvasBackground();
      renderCanvasContent();
      return;
    }
    const record = {
      startedAt:performance.now(),
      navigationPreview:view.classList.contains("canvas-navigation-previewing"),
      scale:state.scale,
    };
    canvasRenderTimedStage(record, "backgroundMs", renderCanvasBackground);
    canvasRenderTimedStage(record, "contentMs", () => renderCanvasContentTimed(record));
    record.totalMs = performance.now() - record.startedAt;
    canvasRenderTiming.records.push(record);
    if (canvasRenderTiming.records.length > canvasRenderTiming.limit) canvasRenderTiming.records.splice(0, canvasRenderTiming.records.length - canvasRenderTiming.limit);
  }
