// The pictures the AI is shown.
  function visibleInkBounds(visible) {
    let bounds = null;
    for (const [k] of tiles) {
      const [tx, ty] = k.split(",").map(Number),
        tileBox = { x: tx * TILE, y: ty * TILE, w: TILE, h: TILE },
        part = intersection(tileBox, visible);
      if (!part) continue;
      let ink = state.inkBounds.get(k);
      if (ink === undefined) {
        const c = tiles.get(k);
        ink = c ? inkBox(c, Math.min(TILE, SIZE - tx * TILE), Math.min(TILE, SIZE - ty * TILE)) : null;
        state.inkBounds.set(k, ink);
      }
      if (!ink) continue;
      const found = intersection({ x: tileBox.x + ink.x, y: tileBox.y + ink.y, w: ink.w, h: ink.h }, visible);
      if (!found) continue;
      bounds = bounds
        ? {
            x: Math.min(bounds.x, found.x),
            y: Math.min(bounds.y, found.y),
            w: Math.max(bounds.x + bounds.w, found.x + found.w) - Math.min(bounds.x, found.x),
            h: Math.max(bounds.y + bounds.h, found.y + found.h) - Math.min(bounds.y, found.y),
          }
        : found;
    }
    return bounds;
  }
  function mapHotspots(sourceRect, imageSize, points, latestRect = sourceRect) {
    const columns = 8,
      rows = 8,
      cellW = sourceRect.w / columns,
      cellH = sourceRect.h / rows,
      result = [];
    for (const point of points) {
      if (point.x < sourceRect.x || point.x > sourceRect.x + sourceRect.w || point.y < sourceRect.y || point.y > sourceRect.y + sourceRect.h) continue;
      if (point.x < latestRect.x || point.x >= latestRect.x + latestRect.w || point.y < latestRect.y || point.y >= latestRect.y + latestRect.h) continue;
      const col = Math.min(columns - 1, Math.max(0, Math.floor((point.x - sourceRect.x) / cellW))),
        row = Math.min(rows - 1, Math.max(0, Math.floor((point.y - sourceRect.y) / cellH))),
        previous = result.at(-1);
      if (previous && previous.cell[0] === col && previous.cell[1] === row) continue;
      result.push({
        cell: [col, row],
        imageRect: {
          x: Math.round((col * imageSize.w) / columns),
          y: Math.round((row * imageSize.h) / rows),
          w: Math.ceil(imageSize.w / columns),
          h: Math.ceil(imageSize.h / rows),
        },
      });
    }
    return {
      columns,
      rows,
      order: "oldest-to-newest",
      attention: "newest unconsumed pen path; use ordered cells to read and apply every edit inside latestInput.imageRect",
      hotspots: result.slice(-64),
    };
  }
  function captureRectFor(latestBox, visible) {
    // Retained dirty ink from a failed request must never expand the next capture beyond what the user can currently see.
    return visible;
  }
  function planViewportImage(latestBox, captureCurrentViewport = false, captureRegion = null, captureWholeInput = false) {
    const visible = captureWholeInput ? { x:0, y:0, w:SIZE, h:SIZE } : viewportRect();
    if (!visible) return null;
    const captureRect = captureRegion ? intersection(captureRegion, captureWholeInput ? { x:0, y:0, w:SIZE, h:SIZE } : visible) || visible : captureRectFor(latestBox, visible),
      ink = unionLocalBounds(widgetBounds(captureRect), unionLocalBounds(unionLocalBounds(unionLocalBounds(visibleInkBounds(captureRect), imageBounds(captureRect)), textBoxBounds(captureRect)), animationBounds(captureRect))),
      useFullViewport = captureCurrentViewport || Boolean(latestBox && !intersection(latestBox, captureRect));
    if (!useFullViewport && !ink) return null;
    const margin = Math.max(120, Math.min(640, 160 / state.scale)),
      left = useFullViewport ? captureRect.x : Math.max(captureRect.x, ink.x - margin),
      top = useFullViewport ? captureRect.y : Math.max(captureRect.y, ink.y - margin),
      right = useFullViewport ? captureRect.x + captureRect.w : Math.min(captureRect.x + captureRect.w, ink.x + ink.w + margin),
      bottom = useFullViewport ? captureRect.y + captureRect.h : Math.min(captureRect.y + captureRect.h, ink.y + ink.h + margin),
      sourceRect = { x: left, y: top, w: right - left, h: bottom - top },
      // Keep ceil(source * scale) inside the server limits despite floating-point drift.
      imageScale = Math.min(1, MAX_ATLAS_WIDTH / sourceRect.w, MAX_ATLAS_HEIGHT / sourceRect.h) * (1 - Number.EPSILON * 4),
      imageSize = {
        w: Math.max(1, Math.min(MAX_ATLAS_WIDTH, Math.ceil(sourceRect.w * imageScale))),
        h: Math.max(1, Math.min(MAX_ATLAS_HEIGHT, Math.ceil(sourceRect.h * imageScale))),
      },
      latestVisible = latestBox ? intersection(latestBox, sourceRect) || { ...sourceRect } : captureCurrentViewport ? { ...sourceRect } : null;
    if (!latestVisible) return null;
    return { visible, captureRect, sourceRect, imageScale, imageSize, latestVisible };
  }
  function buildViewportImage(hotspotPoints, latestBox, captureCurrentViewport = false, capturePlan = null, captureRegion = null, captureWholeInput = false) {
    const plan = capturePlan || planViewportImage(latestBox, captureCurrentViewport, captureRegion, captureWholeInput);
    if (!plan) return null;
    const { visible, captureRect, sourceRect, imageScale, imageSize, latestVisible } = plan,
      out = offscreen(imageSize.w, imageSize.h),
      q = out.getContext("2d"),
      captureTime = performance.now();
    q.fillStyle = "#fff";
    q.fillRect(0, 0, out.width, out.height);
    q.setTransform(imageScale, 0, 0, imageScale, -sourceRect.x * imageScale, -sourceRect.y * imageScale);
    q.globalAlpha = 0.42;
    drawAnimationsToContext(q, sourceRect, captureTime);
    drawWidgetsToContext(q, sourceRect);
    drawImagesToContext(q, sourceRect);
    drawTextBoxesToContext(q, sourceRect);
    forTiles(sourceRect.x, sourceRect.y, sourceRect.w, sourceRect.h, (c, tx, ty) => q.drawImage(c, tx * TILE, ty * TILE), false);
    drawSharpOverlays(q, sourceRect);
    q.globalAlpha = 1;
    q.save();
    q.beginPath();
    q.rect(latestVisible.x, latestVisible.y, latestVisible.w, latestVisible.h);
    q.clip();
    drawAnimationsToContext(q, latestVisible, captureTime);
    drawWidgetsToContext(q, latestVisible);
    drawImagesToContext(q, latestVisible);
    drawTextBoxesToContext(q, latestVisible);
    forTiles(latestVisible.x, latestVisible.y, latestVisible.w, latestVisible.h, (c, tx, ty) => q.drawImage(c, tx * TILE, ty * TILE), false);
    drawSharpOverlays(q, latestVisible);
    q.restore();
    const focusInset = FOCUS_INSET_ENABLED ? drawFocusInset(out, latestVisible, sourceRect, imageScale, captureTime) : null,
      hotspotGrid = mapHotspots(sourceRect, imageSize, hotspotPoints, latestVisible);
    debug("atlas-built", {
      scope: captureWholeInput ? "complete-input" : captureCurrentViewport ? "current-viewport" : "visible-content",
      visibleRect: visible,
      captureRect,
      sourceRect,
      imageSize,
      imageScale: Number(imageScale.toFixed(4)),
      latestBox: latestVisible,
      focusInset,
      hotspots: hotspotGrid.hotspots.length,
    });
    return {
      atlasImage: out.toDataURL("image/png"),
      atlasSize: imageSize,
      visibleRect: visible,
      captureRect,
      sourceRect,
      imageScale,
      changedBox: latestVisible,
      focusInset,
      hotspotGrid,
    };
  }
  function emergencyViewportImage(hotspotPoints, latestBox, captureRegion = null, captureWholeInput = false) {
    let visible = null;
    try { visible = captureWholeInput ? { x:0, y:0, w:SIZE, h:SIZE } : viewportRect(); } catch {}
    if (!visible) visible = { x:0, y:0, w:1, h:1 };
    const sourceRect = captureRegion ? intersection(captureRegion, captureWholeInput ? { x:0, y:0, w:SIZE, h:SIZE } : visible) || { ...visible } : { ...visible },
      latestVisible = latestBox ? intersection(latestBox, sourceRect) || { ...sourceRect } : { ...sourceRect },
      imageScale = Math.min(1, MAX_ATLAS_WIDTH / sourceRect.w, MAX_ATLAS_HEIGHT / sourceRect.h) * (1 - Number.EPSILON * 4),
      imageSize = {
        w:Math.max(1, Math.min(MAX_ATLAS_WIDTH, Math.ceil(sourceRect.w * imageScale))),
        h:Math.max(1, Math.min(MAX_ATLAS_HEIGHT, Math.ceil(sourceRect.h * imageScale))),
      },
      plan = { visible, captureRect:{ ...visible }, sourceRect, imageScale, imageSize, latestVisible };
    try {
      const packed = buildViewportImage(hotspotPoints, latestBox, true, plan, captureRegion, captureWholeInput);
      if (packed) return packed;
    } catch (error) {
      debug("ai-preparation-degraded", { stage:"viewport-atlas-emergency", error:String(error?.message || error).slice(0, 300) });
    }
    // A missing full-input capture cannot supply the user's Refine instructions.
    if (captureWholeInput) return null;
    const fallbackScale = Math.min(1, 1 / sourceRect.w, 1 / sourceRect.h);
    return {
      atlasImage:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      atlasSize:{ w:1, h:1 },
      visibleRect:{ ...visible },
      captureRect:{ ...visible },
      sourceRect,
      imageScale:fallbackScale,
      changedBox:latestVisible,
      focusInset:null,
      hotspotGrid:{ columns:8, rows:8, order:"oldest-to-newest", attention:"newest unconsumed pen path; use ordered cells to read and apply every edit inside latestInput.imageRect", hotspots:[] },
    };
  }
  function renderSelectionImage(selection, maxSide = Infinity) {
    if (!selection || selection.phase !== "active") return null;
    const content = selectionContentBounds(selection);
    if (!content || content.w <= 0 || content.h <= 0) return null;
    // Use the lasso's own minimum bounding rectangle; the polygon exterior stays white.
    const sourceRect = { ...selection.box },
      imageScale = Math.min(1, Math.min(maxSide, MAX_ATLAS_WIDTH) / sourceRect.w, Math.min(maxSide, MAX_ATLAS_HEIGHT) / sourceRect.h) * (1 - Number.EPSILON * 4),
      imageSize = {
        w: Math.max(1, Math.min(MAX_ATLAS_WIDTH, Math.ceil(sourceRect.w * imageScale))),
        h: Math.max(1, Math.min(MAX_ATLAS_HEIGHT, Math.ceil(sourceRect.h * imageScale))),
      },
      out = offscreen(imageSize.w, imageSize.h),
      q = out.getContext("2d");
    q.fillStyle = "#fff";
    q.fillRect(0, 0, out.width, out.height);
    if (!selection.regionOnly) {
      q.setTransform(imageScale, 0, 0, imageScale, -sourceRect.x * imageScale, -sourceRect.y * imageScale);
      for (const object of selection.objects || []) {
        const item = object.item;
        if (object.kind === "animations") drawAnimationInstance(q, item, performance.now());
        else q.drawImage(item.image, item.x, item.y, item.w, item.h);
      }
      for (const fragment of selection.fragments || []) {
        const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
        q.drawImage(fragment.renderImage || fragment.image, target.x, target.y, target.w, target.h);
      }
      q.setTransform(1, 0, 0, 1, 0, 0);
      return { out, sourceRect, imageSize, imageScale, content };
    }
    q.save();
    q.setTransform(imageScale, 0, 0, imageScale, -sourceRect.x * imageScale, -sourceRect.y * imageScale);
    traceSelectionPath(q, selectionPathFor(selection));
    q.clip("evenodd");
    drawAnimationsToContext(q, sourceRect, performance.now());
    if (state.frontCanvasObjectKind === "widget") {
      drawImagesToContext(q, sourceRect);
      drawWidgetsToContext(q, sourceRect);
    } else {
      drawWidgetsToContext(q, sourceRect);
      drawImagesToContext(q, sourceRect);
    }
    forTiles(sourceRect.x, sourceRect.y, sourceRect.w, sourceRect.h, (canvas, tx, ty) => q.drawImage(canvas, tx * TILE, ty * TILE), false);
    drawSharpOverlays(q, sourceRect);
    drawTextBoxesToContext(q, sourceRect);
    q.restore();
    q.setTransform(1, 0, 0, 1, 0, 0);
    return { out, sourceRect, imageSize, imageScale, content };
  }
  function buildSelectionImage(selection, maxSide = Infinity) {
    const rendered = renderSelectionImage(selection, maxSide);
    if (!rendered) return null;
    const { out, sourceRect, imageSize, imageScale, content } = rendered;
    const path = selectionPathFor(selection),
      context = {
        box: { ...selection.box },
        path: path.map((point) => ({ x: point.x, y: point.y })),
        closed: true,
      },
      contentRect = { ...content };
    debug("selection-atlas-built", {
      sourceRect,
      contentRect,
      imageSize,
      imageScale: Number(imageScale.toFixed(4)),
      pathPoints: path.length,
    });
    return {
      atlasImage: out.toDataURL("image/png"),
      atlasSize: imageSize,
      visibleRect: { x: 0, y: 0, w: SIZE, h: SIZE },
      captureRect: { ...sourceRect },
      sourceRect,
      imageScale,
      changedBox: { ...sourceRect },
      focusInset: null,
      hotspotGrid: { columns: 8, rows: 8, order: "oldest-to-newest", attention: "newest unconsumed pen path; use ordered cells to read and apply every edit inside latestInput.imageRect", hotspots: [] },
      selectionContext: context,
    };
  }
  function drawFocusInset(out, latestBox, sourceRect, mainScale, captureTime = performance.now()) {
    const largeInput = latestBox.w > 1800 || latestBox.h > 1200,
      padding = largeInput ? Math.max(40, Math.min(120, Math.max(latestBox.w, latestBox.h) * 0.04)) : Math.max(50, Math.min(280, Math.max(latestBox.w, latestBox.h) * 0.18)),
      w = Math.min(sourceRect.w, Math.max(220, latestBox.w + padding * 2)),
      h = Math.min(sourceRect.h, Math.max(160, latestBox.h + padding * 2)),
      x = Math.max(sourceRect.x, Math.min(sourceRect.x + sourceRect.w - w, latestBox.x + latestBox.w / 2 - w / 2)),
      y = Math.max(sourceRect.y, Math.min(sourceRect.y + sourceRect.h - h, latestBox.y + latestBox.h / 2 - h / 2)),
      focusRect = { x, y, w, h },
      targetW = largeInput ? Math.min(1500, out.width * 0.72) : 640,
      targetH = largeInput ? Math.min(1000, out.height * 0.82) : 420,
      focusScale = Math.min(3, targetW / w, targetH / h, Math.max(0.01, (out.width - 24) / w), Math.max(0.01, (out.height - 24) / h)),
      latestPixels = { w: latestBox.w * mainScale, h: latestBox.h * mainScale };
    if (focusScale <= mainScale * 1.05 || (!largeInput && focusScale <= mainScale * 1.35 && latestPixels.w >= 180 && latestPixels.h >= 100)) return null;
    const contentW = Math.max(1, Math.ceil(w * focusScale)),
      contentH = Math.max(1, Math.ceil(h * focusScale)),
      latestCenter = {
        x: (latestBox.x + latestBox.w / 2 - sourceRect.x) * mainScale,
        y: (latestBox.y + latestBox.h / 2 - sourceRect.y) * mainScale,
      },
      insetPadding = 12,
      positions = [
        { x: insetPadding, y: insetPadding },
        { x: out.width - contentW - insetPadding, y: insetPadding },
        { x: insetPadding, y: out.height - contentH - insetPadding },
        { x: out.width - contentW - insetPadding, y: out.height - contentH - insetPadding },
      ].filter((position) => position.x >= insetPadding && position.y >= insetPadding),
      distance = (position) => Math.hypot(position.x + contentW / 2 - latestCenter.x, position.y + contentH / 2 - latestCenter.y),
      position = positions.sort((a, b) => distance(b) - distance(a))[0];
    if (!position) return null;
    const q = out.getContext("2d");
    q.save();
    q.setTransform(1, 0, 0, 1, 0, 0);
    q.fillStyle = "#fff";
    q.fillRect(position.x - 5, position.y - 5, contentW + 10, contentH + 10);
    q.beginPath();
    q.rect(position.x, position.y, contentW, contentH);
    q.clip();
    q.setTransform(focusScale, 0, 0, focusScale, position.x - focusRect.x * focusScale, position.y - focusRect.y * focusScale);
    q.globalAlpha = 0.32;
    drawImagesToContext(q, focusRect);
    drawTextBoxesToContext(q, focusRect);
    forTiles(focusRect.x, focusRect.y, focusRect.w, focusRect.h, (c, tx, ty) => q.drawImage(c, tx * TILE, ty * TILE), false);
    q.globalAlpha = 1;
    drawSharpOverlays(q, focusRect);
    drawAnimationsToContext(q, focusRect, captureTime);
    q.save();
    q.beginPath();
    q.rect(latestBox.x, latestBox.y, latestBox.w, latestBox.h);
    q.clip();
    drawImagesToContext(q, latestBox);
    drawTextBoxesToContext(q, latestBox);
    forTiles(latestBox.x, latestBox.y, latestBox.w, latestBox.h, (c, tx, ty) => q.drawImage(c, tx * TILE, ty * TILE), false);
    q.restore();
    drawSharpOverlays(q, latestBox);
    drawAnimationsToContext(q, latestBox, captureTime);
    q.restore();
    q.save();
    q.setTransform(1, 0, 0, 1, 0, 0);
    q.strokeStyle = "#64748b";
    q.lineWidth = 2;
    q.strokeRect(position.x - 4, position.y - 4, contentW + 8, contentH + 8);
    q.restore();
    return {
      sourceRect: focusRect,
      imageRect: { x: position.x, y: position.y, w: contentW, h: contentH },
      imageScale: focusScale,
      purpose: "magnified duplicate of latestInput for handwriting transcription only",
    };
  }
  function containsRect(outer, inner) {
    const epsilon = 0.001;
    return inner.x >= outer.x - epsilon && inner.y >= outer.y - epsilon && inner.x + inner.w <= outer.x + outer.w + epsilon && inner.y + inner.h <= outer.y + outer.h + epsilon;
  }
  const n = (v, min = 0, max = SIZE) => Number.isFinite(v) && v >= min && v <= max;
  function matchedFontSize(value) {
    const screenReadable = 42 / Math.max(0.03, state.scale);
    return Math.max(24, Math.min(650, Math.max(+value || 180, screenReadable)));
  }
  function matchedTextFontSize(value, text) {
    const size = matchedFontSize(value),
      characters = Array.from(String(text).replace(/\s/g, "")).length;
    return characters < 10 ? size : Math.max(24, size * 0.5);
  }
  function normalizeCommandPlacements(commands, packed, latestBox) {
    if (commands.length !== 1) return commands;
    const capture = packed.captureRect,
      padding = Math.max(80, Math.min(320, latestBox.h * 0.15)),
      command = commands[0];
    if (command.tool !== "write_text" && command.tool !== "draw_formula") return commands;
    if (packed.selectionContext) return commands;
    const width = command.tool === "write_text" ? command.maxWidth : command.fontSize,
      height = command.tool === "write_text" ? command.fontSize * command.lineHeight * 2 : command.fontSize * 1.8,
      farAbove = command.y + Math.max(command.fontSize || 100, 120) < capture.y,
      suspiciousCanvasTop = command.y < capture.y + Math.max(200, capture.h * 0.04) && command.y + Math.max(command.fontSize || 100, 120) < latestBox.y - Math.max(400, capture.h * 0.12),
      farOutside = command.y > capture.y + capture.h || command.x > capture.x + capture.w || command.x + width < capture.x;
    if (!farAbove && !suspiciousCanvasTop && !farOutside) return commands;
    const next = { ...command },
      preferredY = Math.max(capture.y, Math.min(capture.y + capture.h - Math.min(height, capture.h), latestBox.y + latestBox.h + padding));
    next.x = Math.max(capture.x, Math.min(capture.x + capture.w - Math.min(width, capture.w), latestBox.x));
    next.y = Math.max(0, Math.min(SIZE - height, preferredY));
    if (next.tool === "write_text") next.maxWidth = Math.max(next.fontSize, Math.min(next.maxWidth, SIZE - next.x));
    return [next];
  }
  function widgetGeometryForViewport(visibleRect) {
    const bucket = (value) => Math.ceil(Math.min(SIZE, Math.max(1, Number(value) || 1)) / 1000) * 1000,
      viewportW = bucket(visibleRect?.w), viewportH = bucket(visibleRect?.h);
    return {
      max:{ w:Math.max(300,Math.round(viewportW/2)), h:Math.max(200,Math.round(viewportH/2)) },
    };
  }
