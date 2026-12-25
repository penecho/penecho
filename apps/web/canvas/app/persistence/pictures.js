// A Canvas as a picture or a PDF.
  function snapshotPreview(width = 640, height = 426) {
    const preview = offscreen(width, height),
      q = preview.getContext("2d"),
      bounds = unionLocalBounds(unionLocalBounds(unionLocalBounds(unionLocalBounds(visibleInkBounds({ x:0, y:0, w:SIZE, h:SIZE }), imageBounds()), textBoxBounds()), animationBounds()), widgetBounds());
    q.fillStyle = state.paint.paper;
    q.fillRect(0, 0, preview.width, preview.height);
    if (!bounds) return preview;
    const pad = 8,
      scale = Math.min((preview.width - pad * 2) / bounds.w, (preview.height - pad * 2) / bounds.h),
      dx = (preview.width - bounds.w * scale) / 2,
      dy = (preview.height - bounds.h * scale) / 2;
    const captureTime = performance.now();
    q.save();
    q.setTransform(scale, 0, 0, scale, dx - bounds.x * scale, dy - bounds.y * scale);
    drawAnimationsToContext(q, bounds, captureTime);
    drawWidgetsToContext(q, bounds);
    drawImagesToContext(q, bounds);
    drawTextBoxesToContext(q, bounds);
    q.restore();
    for (const [k, canvas] of tiles) {
      const [tx, ty] = k.split(",").map(Number),
        x = tx * TILE,
        y = ty * TILE;
      if (!intersection({ x, y, w: TILE, h: TILE }, bounds)) continue;
      q.drawImage(canvas, dx + (x - bounds.x) * scale, dy + (y - bounds.y) * scale, TILE * scale, TILE * scale);
    }
    q.save();
    q.setTransform(scale, 0, 0, scale, dx - bounds.x * scale, dy - bounds.y * scale);
    drawSharpOverlays(q, bounds);
    q.restore();
    return preview;
  }
  function exportInkBounds() {
    let bounds = null;
    for (const [tileKey, tileCanvas] of tiles) {
      const [tx, ty] = tileKey.split(",").map(Number),
        ink = inkBox(tileCanvas, Math.min(TILE, SIZE - tx * TILE), Math.min(TILE, SIZE - ty * TILE));
      if (!ink) continue;
      state.inkBounds.set(tileKey, ink);
      bounds = unionLocalBounds(bounds, { x: tx * TILE + ink.x, y: ty * TILE + ink.y, w: ink.w, h: ink.h });
    }
    bounds = unionLocalBounds(bounds, animationBounds());
    bounds = unionLocalBounds(bounds, imageBounds());
    bounds = unionLocalBounds(bounds, textBoxBounds());
    bounds = unionLocalBounds(bounds, widgetBounds());
    const selection = state.selection;
    if (selection?.phase !== "active") return bounds;
    for (const fragment of selection.fragments) {
      const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
      bounds = unionLocalBounds(bounds, target);
    }
    return bounds;
  }
  function exportRegion(padding = TILE) {
    const ink = exportInkBounds();
    if (!ink) return null;
    const x = Math.floor(ink.x) - padding,
      y = Math.floor(ink.y) - padding,
      right = Math.ceil(ink.x + ink.w) + padding,
      bottom = Math.ceil(ink.y + ink.h) + padding;
    return { x, y, w: right - x, h: bottom - y };
  }
  // reuseUntouched: an autosave's picture of the whole Canvas, which keeps the pictures of Widgets nobody touched (PE-1782).
  async function renderExportCanvas(selected = null, assertCurrent = null, maxPixels = EXPORT_MAX_PIXELS, padding, reuseUntouched = false) {
    const region = selected ? { ...selected.box } : exportRegion(padding);
    if (!region) return null;
    let scale = Math.min(CANVAS_DOWNLOAD_RESOLUTION_SCALE, EXPORT_MAX_DIMENSION / region.w, EXPORT_MAX_DIMENSION / region.h, Math.sqrt(EXPORT_MAX_PIXELS / (region.w * region.h)));
    // A smaller pixel budget (Download PDF) renders less instead of downsampling later.
    scale = Math.min(scale, Math.sqrt(maxPixels / (region.w * region.h)));
    // Only Widgets that the lasso itself touches contribute pixels. Lasso
    // downloads require a successful current-frame capture; ordinary Canvas
    // exports retain their existing same-version fallback.
    const prepared = await ensureWidgetSnapshots(selected ? widgetsRequiredForCapture(region, selectionPathFor(selected)) : capturableWidgets(null),
      { highResolution:true, currentFrame:Boolean(selected), reuseUntouched:Boolean(reuseUntouched && !selected), pictureScale:scale });
    if (!prepared.complete) throw widgetSnapshotsUnavailableError(prepared);
    if (prepared.failures.length) debug("widget-export-cached", { error:String(prepared.failures[0]?.message || prepared.failures[0]).slice(0, 300) });
    assertCurrent?.();
    const canvas = offscreen(Math.max(1, Math.ceil(region.w * scale)), Math.max(1, Math.ceil(region.h * scale))),
      context = canvas.getContext("2d");
    const captureTime = performance.now();
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.fillStyle = state.paint.paper;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.setTransform(scale, 0, 0, scale, -region.x * scale, -region.y * scale);
    if (selected) {
      traceSelectionPath(context, selectionPathFor(selected));
      context.clip("evenodd");
    }
    if (state.gridVisible) drawCanvasLineGrid(context, region, scale);
    drawAnimationsToContext(context, region, captureTime);
    if (!selected || state.frontCanvasObjectKind !== "widget") {
      drawWidgetsToContext(context, region);
      drawImagesToContext(context, region);
    } else {
      drawImagesToContext(context, region);
      drawWidgetsToContext(context, region);
    }
    if (!selected) drawTextBoxesToContext(context, region);
    for (const [tileKey, tileCanvas] of tiles) {
      const [tx, ty] = tileKey.split(",").map(Number),
        x = tx * TILE,
        y = ty * TILE;
      if (intersection({ x, y, w: TILE, h: TILE }, region)) context.drawImage(tileCanvas, x, y);
    }
    drawSharpOverlays(context, region);
    const selection = state.selection;
    if (selection?.phase === "active")
      for (const fragment of selection.fragments) {
        const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
        context.drawImage(fragment.renderImage || fragment.image, target.x, target.y, target.w, target.h);
      }
    if (selected) drawTextBoxesToContext(context, region);
    context.restore();
    return canvas;
  }
  function exportFilename() {
    const now = new Date(),
      pad = (value) => String(value).padStart(2, "0");
    return `penecho-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.png`;
  }
  async function exportCanvasPng() {
    const buttons = [document.querySelector("#exportPngBtn"), canvasViewDownloadButton].filter(Boolean);
    if (buttons.some(button => button.disabled)) return;
    for (const button of buttons) button.disabled = true;
    let canvas = null;
    try {
      canvas = await renderExportCanvas();
      if (!canvas) {
        setStatusKey("emptyCanvas");
        return;
      }
      const blob = await canvasBlob(canvas),
        url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.href = url;
      link.download = exportFilename();
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusKey("exportComplete");
    } catch (error) {
      setStatus(`${t("exportError")}${error.message}`);
    } finally {
      if (canvas) canvas.width = canvas.height = 1;
      for (const button of buttons) button.disabled = false;
    }
  }
  // The PNG export's rendering, within the PDF pixel budget, split into pages.
  // #exportPdfBtn runs it; other surfaces may click that control or call this.
  async function exportCanvasPdf() {
    const buttons = [document.querySelector("#exportPdfBtn"), document.querySelector("#exportPngBtn"), canvasViewDownloadButton].filter(Boolean);
    if (buttons.some(button => button.disabled)) return false;
    for (const button of buttons) button.disabled = true;
    let canvas = null;
    try {
      setStatusKey("pdfPreparing");
      canvas = await renderExportCanvas(null, null, PenEchoPdf.MAX_TOTAL_PIXELS);
      if (!canvas) {
        setStatusKey("emptyCanvas");
        return false;
      }
      const blob = await PenEchoPdf.fromImage(canvas, { opaque:true, pointsPerPixel:PenEchoPdf.POINTS_PER_CSS_PIXEL / CANVAS_DOWNLOAD_RESOLUTION_SCALE, title:currentCanvasDisplayName() || "" });
      PenEchoPdf.save(blob, exportFilename().replace(/\.png$/, ".pdf"));
      setStatusKey("pdfDownloaded");
      return true;
    } catch (error) {
      setStatus(`${t("pdfFailed")}: ${String(error?.message || error)}`);
      return false;
    } finally {
      if (canvas) canvas.width = canvas.height = 1;
      for (const button of buttons) button.disabled = false;
    }
  }
  async function exportSelectionPng(target, button = null) {
    if (!assistSelectionTargetValid(target) || target.selection.downloadBusy) return false;
    const selection = target.selection, documentId = canvasDocumentsCurrent().id,
      signature = JSON.stringify({ box:selection.box, path:selectionPathFor(selection) }),
      assertCurrent = () => {
        if (canvasDocumentsCurrent().id !== documentId || !assistSelectionTargetValid(target)
          || signature !== JSON.stringify({ box:selection.box, path:selectionPathFor(selection) })) throw Error(t("selectionDownloadChanged"));
      };
    selection.downloadBusy = true;
    if (button) button.disabled = true;
    let canvas = null;
    try {
      canvas = await renderExportCanvas(selection, assertCurrent);
      if (!canvas) throw Error(t("selectionEmpty"));
      const blob = await canvasBlob(canvas);
      assertCurrent();
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url;
      link.download = exportFilename().replace("penecho-", "penecho-selection-");
      try {
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setStatusKey("exportComplete");
      return true;
    } catch (error) {
      setStatus(`${t("exportError")}${error.message}`);
      return false;
    } finally {
      if (canvas) canvas.width = canvas.height = 1;
      selection.downloadBusy = false;
      if (button) button.disabled = false;
    }
  }
