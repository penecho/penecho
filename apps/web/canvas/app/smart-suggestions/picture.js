// The new ink as a small picture.
  // Results and explicit selections have their own bounds. Ordinary Suggest
  // evaluates all pending input together, without time or proximity grouping.
  function smartSuggestResultCluster() {
    const bar = smartSuggest.bar;
    if (!bar || !["result", "followup"].includes(bar.mode) || bar.target?.selection) return null;
    const owner = bar.mode === "result" ? bar.target : bar.target?.previous || bar.target,
      pending = bar.mode === "result" ? state.pending || state.pendingWidget : null,
      box = assistUnion(owner?.resultBox, pending ? assistPendingBox() : null) || (bar.mode === "followup" ? bar.target?.resultBox || bar.box : null);
    if (!box) return null;
    // Erasure previews show the old ink plus red masks, not the resulting
    // content. Rank only after Keep, using the actual committed pixels.
    if (pending?.items?.some(item => item.erase)) return null;
    const previous = bar.resultCluster?.owner === owner ? bar.resultCluster : null,
      strokeId = smartSuggest.strokes.at(-1)?.id || 0,
      historyEntry = state.history.at(-1),
      geometry = JSON.stringify([box, pending === state.pending ? state.pending?.items?.map(pendingItemBounds) || null : null]);
    if (previous && strokeId > previous.strokeId) return null;
    // Keep a draft's verdict after Keep when the same pixels were committed.
    // Moves, resizes, partial acceptance/rejection and Undo invalidate it.
    const accepted = previous?.pending && !pending && owner?.resultBox
      && previous.geometry === JSON.stringify([box, previous.pending.items?.map(pendingItemBounds) || null]);
    if (previous && (previous.geometry === geometry || accepted) && (previous.historyEntry === historyEntry || accepted)) {
      previous.pending = pending;
      previous.historyEntry = historyEntry;
      previous.geometry = geometry;
      return previous;
    }
    if (previous && !pending && previous.historyEntry !== historyEntry && !accepted) return null;
    const cluster = { result:true, owner, pending, box:{ ...box }, newBox:{ ...box }, strokes:[], recentIds:new Set(),
      key:`result:${++smartSuggest.resultSequence}`, strokeId, geometry, historyEntry, previousAction:bar.action?.id };
    bar.resultCluster = cluster;
    return cluster;
  }
  function smartSuggestCluster(includeDismissed = false) {
    const selection = smartSuggest.selection;
    if (selection && selection === state.selection && selection.phase === "active") {
      if (smartSuggest.dismissedSelection === selection) return null;
      // Widgets and loaded or partially selected ink may have no vector history. The
      // masked raster is authoritative; never infer scope from recent strokes.
      return { selection, strokes:[], recentIds:new Set(), box:{ ...selection.box }, newBox:{ ...selection.box }, key:`selection:${smartSuggest.selectionVersion}` };
    }
    const result = smartSuggestResultCluster();
    if (result) return result;
    const cutoff = smartSuggest.consumedStrokeId,
      members = smartSuggest.strokes.filter(stroke => !stroke.inputConsumed && stroke.id > cutoff && state.history.includes(stroke.historyEntry)),
      input = smartSuggestObjectInput(), dirty = smartSuggestDirtyBox();
    if (!members.length && !input.objects.length && !dirty) return null;
    // Dismissal suppresses offers until new input arrives. It never splits the
    // old pending strokes away from the complete target of that new request.
    if (!includeDismissed && members.length && !members.some(stroke => stroke.id > smartSuggest.dismissedStrokeId)
      && (!input.objectKey || input.objectKey === smartSuggest.dismissedObjectKey)) return null;
    if (!includeDismissed && !members.length && (input.objectKey ? input.objectKey === smartSuggest.dismissedObjectKey : smartSuggest.dismissedStrokeId > 0)) return null;
    let box = members.reduce((box, stroke) => unionLocalBounds(box, stroke.box), unionLocalBounds(input.box, dirty));
    if (!box) return null;
    const pad = Math.max(0, ...members.map(stroke => stroke.size)) + 4;
    box = intersection({ x:box.x-pad, y:box.y-pad, w:box.w+pad*2, h:box.h+pad*2 }, { x:0, y:0, w:SIZE, h:SIZE });
    const unseen = members.filter(stroke => stroke.id > smartSuggest.evaluatedStrokeId), recent = unseen.length ? unseen : [members.at(-1)];
    // The action target includes the same complete input as classification.
    const key = members.length ? members.map(stroke => stroke.id).join(",") : input.objectKey ? "objects" : `dirty:${state.userRevision}:${JSON.stringify(dirty)}`;
    return { ...input, strokes:members, recentIds:new Set(recent.filter(Boolean).map(stroke => stroke.id)), box, newBox:{ ...box }, key:`${key}${input.objectKey ? `:${input.objectKey}` : ""}` };
  }
  // Dirty raster masks remain authoritative even after vector/history eviction.
  function smartSuggestDirtyBox() {
    return state.dirty ? intersection(state.dirty, { x:0, y:0, w:SIZE, h:SIZE }) : null;
  }
  // Keep the complete dirty input, even outside the newest cluster or viewport.
  // Only a small edge margin is context. Nearby clean objects must not widen it.
  function smartSuggestCropRegion(cluster) {
    const margin = 8, canvas = { x:0, y:0, w:SIZE, h:SIZE },
      padded = box => ({ x:box.x-margin, y:box.y-margin, w:box.w+margin*2, h:box.h+margin*2 });
    if (cluster.result || cluster.gesture) {
      // These bounds already include the complete result or gesture target.
      return intersection(padded(cluster.box), canvas);
    }
    const dirty = smartSuggestDirtyBox(), required = unionLocalBounds(cluster.box, dirty),
      visible = viewportRect();
    if (!visible || !dirty && !intersection(cluster.box, visible)) return null;
    return intersection(unionLocalBounds(intersection(padded(required), visible), dirty), canvas);
  }
  // Bound the actual base64 payload, not just the bitmap dimensions. Prefer
  // WebP; retain PNG/JPEG when WebP is unavailable or cannot fit the budget.
  function smartSuggestEncodeImage(source) {
    if (!source?.width || !source?.height) return "";
    let scale = Math.min(1, SMART_SUGGEST_CROP_SIDE / Math.max(source.width, source.height));
    for (let attempt = 0; attempt < 8; attempt++, scale *= 0.75) {
      let canvas = source;
      if (scale < 1) {
        canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(source.width * scale));
        canvas.height = Math.max(1, Math.floor(source.height * scale));
        const context = canvas.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.imageSmoothingQuality = "high";
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
      }
      for (const quality of [0.9, 0.78]) {
        try {
          const webp = canvas.toDataURL("image/webp", quality);
          // Unsupported canvas encoders may silently return PNG instead.
          if (!webp.startsWith("data:image/webp;base64,")) break;
          if (webp.length <= SMART_SUGGEST_IMAGE_MAX_CHARS) return webp;
        } catch { break; }
      }
      const png = canvas.toDataURL("image/png");
      if (!png.startsWith("data:image/png;base64,")) return "";
      if (png.length <= 64 * 1024) return png;
      const jpeg = canvas.toDataURL("image/jpeg", 0.86),
        compact = jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length < png.length * 0.85 ? jpeg : png;
      if (compact.length <= SMART_SUGGEST_IMAGE_MAX_CHARS) return compact;
      const lowerQuality = canvas.toDataURL("image/jpeg", 0.74);
      if (lowerQuality.startsWith("data:image/jpeg;base64,") && lowerQuality.length <= SMART_SUGGEST_IMAGE_MAX_CHARS) return lowerQuality;
    }
    // Never send an oversized or empty image as a text-only classification.
    return "";
  }
  // The dirty mask survives failed ranking, pauses, stroke-cache eviction and
  // Undo-history pruning. Use actual raster pixels so erased ink stays erased.
  function drawSmartSuggestDirtyInk(context, region) {
    const dirty = smartSuggestDirtyBox(), clipped = dirty && intersection(dirty, region);
    if (!clipped || !state.dirtyInkTiles?.size) return;
    const scratch = document.createElement("canvas");
    scratch.width = scratch.height = TILE;
    const maskContext = scratch.getContext("2d");
    context.save();
    context.globalAlpha = 1;
    context.beginPath();
    context.rect(clipped.x, clipped.y, clipped.w, clipped.h);
    context.clip();
    forTiles(clipped.x, clipped.y, clipped.w, clipped.h, (canvas, tx, ty) => {
      const mask = state.dirtyInkTiles.get(`${tx},${ty}`);
      if (!mask) return;
      maskContext.clearRect(0, 0, TILE, TILE);
      maskContext.drawImage(canvas, 0, 0);
      maskContext.globalCompositeOperation = "destination-in";
      maskContext.drawImage(mask, 0, 0, TILE, TILE);
      maskContext.globalCompositeOperation = "source-over";
      context.drawImage(scratch, tx * TILE, ty * TILE);
    }, false);
    context.restore();
  }
  // Keep clean context readable and every pending ink contribution at full
  // contrast, irrespective of which strokes a previous LLM call classified.
  function smartSuggestCrop(cluster, region = null, includeDirty = true) {
    if (cluster.selection) return smartSuggestEncodeImage(renderSelectionImage(cluster.selection, SMART_SUGGEST_CROP_SIDE)?.out);
    region ||= smartSuggestCropRegion(cluster);
    if (!region) return "";
    // Recheck the mandatory bounds immediately before encoding the pixels.
    if (includeDirty && !cluster.result) region = unionLocalBounds(region, smartSuggestDirtyBox());
    const scale = Math.min(1, SMART_SUGGEST_CROP_SIDE / Math.max(region.w, region.h)),
      out = document.createElement("canvas");
    out.width = Math.max(16, Math.round(region.w * scale));
    out.height = Math.max(16, Math.round(region.h * scale));
    const context = out.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, out.width, out.height);
    context.save();
    context.globalAlpha = 0.55;
    context.setTransform(scale, 0, 0, scale, -region.x * scale, -region.y * scale);
    drawSmartSuggestScene(context, region);
    if (cluster.result) {
      context.globalAlpha = 1;
      context.beginPath();
      context.rect(cluster.box.x, cluster.box.y, cluster.box.w, cluster.box.h);
      context.clip();
      context.fillStyle = "#ffffff";
      context.fillRect(cluster.box.x, cluster.box.y, cluster.box.w, cluster.box.h);
      drawSmartSuggestScene(context, region);
      if (cluster.pending && cluster.pending === state.pending) drawPending({ ...state.pending, revealProgress:1 }, context, { chrome:false });
    } else if (cluster.gesture) {
      // Only the command mark is dark. Other unprocessed ink is context, not
      // another part of this gesture (especially important for Widget edits).
      context.globalAlpha = 1; context.lineCap = context.lineJoin = "round";
      for (const record of cluster.strokes) {
        context.strokeStyle = record.color || "#202938"; context.lineWidth = record.size;
        context.beginPath(); record.points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)); context.stroke();
      }
    } else {
      // Restore pending objects at full contrast, in the same placed-object
      // order as the Canvas, before emphasizing pending raster ink.
      context.globalAlpha = 1;
      const input = smartSuggestObjectInput(), kinds = state.frontPlacedCanvasObjectKind === "text-box" ? ["image", "text"] : ["text", "image"];
      for (const kind of kinds) for (const object of input.objects) {
        if (object.kind === kind && intersection(object.box, region)) context.drawImage(object.item.image, object.box.x, object.box.y, object.box.w, object.box.h);
      }
      drawSmartSuggestDirtyInk(context, region);
    }
    context.restore();
    return smartSuggestEncodeImage(out);
  }
  function drawSmartSuggestScene(context, region) {
    drawAnimationsToContext(context, region, performance.now());
    drawWidgetsToContext(context, region);
    drawImagesToContext(context, region);
    drawTextBoxesToContext(context, region);
    forTiles(region.x, region.y, region.w, region.h, (canvas, tx, ty) => context.drawImage(canvas, tx * TILE, ty * TILE), false);
    drawSharpOverlays(context, region);
  }

  // Shape fitting is cached per cluster; exact (already snapped or tool-drawn)
  // strokes are diagram context but never "clean up" candidates.
  function assistAnalyze(cluster) {
    if (smartSuggest.analysisKey === cluster.key && smartSuggest.analysis) return smartSuggest.analysis;
    const fits = cluster.strokes.length <= 12 ? SMART_SUGGEST.fitStrokes(cluster.strokes.map(stroke => stroke.points)) : [],
      shapes = SMART_SUGGEST.shapeSummary(fits, cluster.strokes.length, cluster.box),
      rough = shapes ? shapes.fits.filter(fit => fit.strokeIndexes.some(index => !cluster.strokes[index]?.exact)) : [],
      counts = shapes ? {
        closed:shapes.fits.filter(fit => fit.closed).length,
        arrows:shapes.fits.filter(fit => fit.type === "arrow").length,
        rectangles:shapes.fits.filter(fit => ["rectangle", "square"].includes(fit.type)).length,
      } : null;
    smartSuggest.analysis = { fits, shapes, rough, counts };
    smartSuggest.analysisKey = cluster.key;
    return smartSuggest.analysis;
  }
  function smartSuggestFeatures(cluster, fits, shapes) {
    if (cluster.selection) return { ink:{ w:cluster.box.w, h:cluster.box.h }, persona:state.theme, locale:state.language };
    const overlaps = [];
    const intersects = item => item && item.x < cluster.box.x + cluster.box.w && item.x + item.w > cluster.box.x && item.y < cluster.box.y + cluster.box.h && item.y + item.h > cluster.box.y;
    for (const widget of state.widgets || []) if (intersects(widget)) overlaps.push(`widget "${String(widget.title || "").slice(0, 40)}"`);
    for (const image of state.images || []) if (intersects(image)) overlaps.push(image.plotExpression ? `plot y=${image.plotExpression}` : "image");
    const typed = state.latestTypedInput && intersects(state.latestTypedInput.box) ? state.latestTypedInput.text : "";
    return {
      ink:{ strokes:cluster.strokes.length, closed:fits.filter(fit => fit.closed).length, w:cluster.box.w, h:cluster.box.h },
      shape:shapes ? { type:shapes.type, residual:shapes.residual, covers:shapes.covers, total:shapes.total } : null,
      overlaps,
      typedText:typed,
      profile:smartSuggest.profile,
      persona:state.theme,
      locale:state.language,
      recent:smartSuggest.recent,
    };
  }
