  // Fill tool: paints the enclosed area under a tap into the ink tiles, behind
  // the strokes, as one undoable change. The region search is PENECHO_FILL
  // (packages/shared/fill.js); only the visible part of the Canvas is searched. Fill
  // pixels carry alpha FILL.LIMITS.fillAlpha, which marks them as a fill.
  function canvasFillVisibleBox() {
    // Whole Canvas pixels, so the mask maps 1:1 onto tile pixels at 100%+.
    const metrics = canvasViewportMetrics(),
      x = Math.max(0, Math.floor(-state.panX / state.scale)),
      y = Math.max(0, Math.floor(-state.panY / state.scale)),
      right = Math.min(SIZE, Math.ceil((metrics.width - state.panX) / state.scale)),
      bottom = Math.min(SIZE, Math.ceil((metrics.height - state.panY) / state.scale));
    return { x, y, w: right - x, h: bottom - y };
  }
  // `edge` (recolor only) holds ready-made RGBA for blended ink edge pixels.
  // `alpha` 255 makes an opaque footprint used to clear pixels first.
  function canvasFillPaint(bits, bounds, rgb, edge = null, alpha = globalThis.PENECHO_FILL.LIMITS.fillAlpha) {
    const c = document.createElement("canvas");
    c.width = bounds.w;
    c.height = bounds.h;
    const q = c.getContext("2d"),
      image = q.createImageData(bounds.w, bounds.h),
      data = image.data;
    if (edge) data.set(edge);
    if (edge && alpha === 255) for (let p = 3; p < data.length; p += 4) if (data[p]) data[p] = 255;
    for (let i = 0, p = 0; i < bits.length; i++, p += 4) {
      if (!bits[i]) continue;
      data[p] = rgb[0];
      data[p + 1] = rgb[1];
      data[p + 2] = rgb[2];
      data[p + 3] = alpha;
    }
    q.putImageData(image, 0, 0);
    return c;
  }
  // The status line can be hidden (studio hides it while AI is paused), so a
  // refused fill also shows a short note at the tap point on the Canvas.
  let canvasFillNoticeTimer = null;
  function canvasFillNotice(point, key) {
    const viewport = document.querySelector("#viewport");
    if (!viewport) return;
    let note = viewport.querySelector(".canvas-fill-notice");
    if (!note) {
      note = document.createElement("div");
      note.className = "canvas-fill-notice";
      note.setAttribute("role", "status");
      note.setAttribute("aria-live", "polite");
      viewport.append(note);
    }
    const box = viewport.getBoundingClientRect(),
      screenBox = (document.querySelector("#screen") || viewport).getBoundingClientRect(),
      x = Math.max(80, Math.min(box.width - 80, screenBox.left - box.left + state.panX + point.x * state.scale)),
      y = Math.max(44, Math.min(box.height - 12, screenBox.top - box.top + state.panY + point.y * state.scale));
    note.textContent = t(key);
    note.style.left = `${Math.round(x)}px`;
    note.style.top = `${Math.round(y)}px`;
    note.hidden = false;
    clearTimeout(canvasFillNoticeTimer);
    canvasFillNoticeTimer = setTimeout(() => { note.hidden = true; }, 2400);
  }
  function fillInkAt(point) {
    const FILL = globalThis.PENECHO_FILL;
    if (!FILL) return "none";
    if (!point || !valid(point)) {
      setStatusKey("outsideCanvas");
      return "outside";
    }
    const started = performance.now(),
      visible = canvasFillVisibleBox();
    if (visible.w <= 0 || visible.h <= 0) return "none";
    save();
    // 2% headroom so rounding the image size up never passes maxPixels.
    const maskScale = Math.min(1, Math.sqrt((FILL.LIMITS.maxPixels * 0.98) / (visible.w * visible.h))),
      width = Math.max(1, Math.ceil(visible.w * maskScale)),
      height = Math.max(1, Math.ceil(visible.h * maskScale)),
      reader = document.createElement("canvas");
    reader.width = width;
    reader.height = height;
    const readCtx = reader.getContext("2d", { willReadFrequently: true });
    readCtx.setTransform(maskScale, 0, 0, maskScale, -visible.x * maskScale, -visible.y * maskScale);
    forTiles(visible.x, visible.y, visible.w, visible.h, (c, tx, ty) => readCtx.drawImage(c, tx * TILE, ty * TILE), false);
    const readMs = performance.now() - started,
      rgb = FILL.parseColor(state.inkColor) || [0, 0, 0],
      result = FILL.region({
        width,
        height,
        rgba: readCtx.getImageData(0, 0, width, height).data,
        seedX: Math.floor((point.x - visible.x) * maskScale),
        seedY: Math.floor((point.y - visible.y) * maskScale),
        gap: Math.max(1, Math.min(FILL.LIMITS.maxGap, Math.round((FILL.LIMITS.gapPx * maskScale) / state.scale))),
        color: rgb,
      });
    const searchMs = performance.now() - started - readMs;
    if (result.status === "open" || result.status === "none") {
      setStatusKey("fillNoClosedArea");
      canvasFillNotice(point, "fillNoClosedArea");
      debug("canvas-fill", { status: result.status, ms: Math.round(performance.now() - started) });
      return result.status;
    }
    if (result.status !== "filled") return result.status;
    const { bounds } = result,
      box = {
        x: visible.x + bounds.x / maskScale,
        y: visible.y + bounds.y / maskScale,
        w: bounds.w / maskScale,
        h: bounds.h / maskScale,
      },
      under = canvasFillPaint(result.mask, bounds, rgb),
      over = result.core ? canvasFillPaint(result.core, bounds, rgb, result.edge) : null,
      // Recolor replaces the old fill pixels: drawing over them would blend
      // the alpha up to 255 and lose the fill mark.
      clear = result.core ? canvasFillPaint(result.core, bounds, rgb, result.edge, 255) : null;
    invalidateSharpOverlays(box);
    let touched = 0;
    forTiles(
      box.x,
      box.y,
      box.w,
      box.h,
      (canvas, tx, ty) => {
        const k = key(tx, ty);
        recordBefore(tx, ty);
        const q = canvas.getContext("2d");
        q.save();
        q.imageSmoothingEnabled = maskScale < 1;
        if (over) {
          q.globalCompositeOperation = "destination-out";
          q.drawImage(clear, box.x - tx * TILE, box.y - ty * TILE, box.w, box.h);
          q.globalCompositeOperation = "source-over";
          q.drawImage(over, box.x - tx * TILE, box.y - ty * TILE, box.w, box.h);
        }
        q.globalCompositeOperation = "destination-over";
        q.drawImage(under, box.x - tx * TILE, box.y - ty * TILE, box.w, box.h);
        q.restore();
        // The painted part is known, so save() need not rescan the tile.
        const left = Math.max(0, Math.floor(box.x - tx * TILE)),
          top = Math.max(0, Math.floor(box.y - ty * TILE)),
          right = Math.min(TILE, Math.ceil(box.x + box.w - tx * TILE)),
          bottom = Math.min(TILE, Math.ceil(box.y + box.h - ty * TILE));
        if (state.inkBounds.has(k) && right > left && bottom > top) extendInkBounds(k, { x: left, y: top, w: right - left, h: bottom - top });
        else state.inkBounds.delete(k);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(k);
        touched++;
      },
      true,
    );
    const paintMs = performance.now() - started - readMs - searchMs;
    state.userRevision++;
    if (state.pending) state.pending.latestUserRevision = state.userRevision;
    saveUserCanvasChange();
    requestRender();
    const timing = { readMs, searchMs, paintMs, ms: performance.now() - started };
    state.lastFillTiming = timing;
    debug("canvas-fill", { status: "filled", mode: result.mode, gap: result.gap, ...Object.fromEntries(Object.entries(timing).map(([k, v]) => [k, Math.round(v)])), maskPixels: bounds.w * bounds.h, tiles: touched });
    return "filled";
  }
