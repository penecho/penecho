// Moving the view to what matters.
  // Screen rectangle left clear by the Notes & AI panel and the floating toolbars.
  function projectLinesClearScreenRect() {
    const { width, height } = canvasFitViewportSize();
    let topChrome = 68, bottomChrome = 72;
    if (typeof document !== "undefined" && typeof canvasElementLayoutRect === "function") {
      for (const selector of [".top-row", "#projectLinesContextStrip:not([hidden])", "#aiPromptBar:not([hidden])", ".canvas-toolbar-top:not([hidden])"]) {
        const el = document.querySelector(selector);
        const rect = el && canvasElementLayoutRect(el);
        if (rect && rect.height > 0 && rect.bottom > 0 && rect.bottom < height * 0.35) topChrome = Math.max(topChrome, rect.bottom);
      }
      for (const selector of ["#bottomBar:not([hidden])", ".bottom-dock:not([hidden])", ".tool-dock:not([hidden])", ".canvas-dock:not([hidden])"]) {
        const el = document.querySelector(selector);
        const rect = el && canvasElementLayoutRect(el);
        if (rect && rect.height > 0 && rect.top > height * 0.65 && rect.top < height) bottomChrome = Math.max(bottomChrome, height - rect.top);
      }
    }
    topChrome = Math.min(topChrome, Math.max(68, height * 0.28));
    bottomChrome = Math.min(bottomChrome, Math.max(72, height * 0.25));
    const padX = Math.min(48, Math.max(20, width * 0.04));
    const padY = Math.min(36, Math.max(18, height * 0.04));
    const left = Math.max(padX, canvasLeftToolsEdge(width)), right = Math.max(left + 120, width - padX);
    const top = topChrome + padY, bottom = Math.max(top + 120, height - bottomChrome - padY);
    return { left, top, width:right - left, height:bottom - top, right, bottom };
  }
  // Smoothly pan/zoom to newly drawn AI content when it landed outside or clipped by the clear viewport.
  function projectLinesFocusWidgets(box, { onlyIfOffscreen = true } = {}) {
    if (!box || !(box.w > 0) || !(box.h > 0)) return false;
    if (state.drawing || state.navigationLocked || state.widgetGesture || state.widgetEdit || state.pendingWidget) return false;
    const clear = projectLinesClearScreenRect();
    const curLeft = state.panX + box.x * state.scale, curTop = state.panY + box.y * state.scale;
    const curRight = curLeft + box.w * state.scale, curBottom = curTop + box.h * state.scale;
    const curW = curRight - curLeft;
    const fitsNow = curLeft >= clear.left - 8 && curTop >= clear.top - 8 && curRight <= clear.right + 8 && curBottom <= clear.bottom + 8;
    const legibleNow = curW >= Math.min(260, clear.width * 0.25) || state.scale >= 0.35;
    if (onlyIfOffscreen && fitsNow && legibleNow) return false;
    const fitScale = Math.min(clear.width / Math.max(1, box.w), clear.height / Math.max(1, box.h));
    const comfortable = Math.min(state.scale, 1.25);
    let targetScale = fitScale < state.scale
      ? fitScale
      : (box.w * state.scale < Math.min(320, clear.width * 0.32) ? Math.min(0.9, fitScale) : comfortable);
    targetScale = Math.max(0.06, Math.min(1.5, targetScale));
    const targetPanX = clear.left + (clear.width - box.w * targetScale) / 2 - box.x * targetScale;
    const targetPanY = clear.top + (clear.height - box.h * targetScale) / 2 - box.y * targetScale;
    const startScale = state.scale, startPanX = state.panX, startPanY = state.panY;
    if (Math.abs(targetScale - startScale) < 0.002 && Math.abs(targetPanX - startPanX) < 2 && Math.abs(targetPanY - startPanY) < 2) return false;
    projectLinesCancelFocus();
    projectLinesFocusBox = box;
    const apply = (s, px, py) => {
      state.scale = s; state.panX = px; state.panY = py;
      if (typeof updateCoordinates === "function") updateCoordinates();
      if (typeof requestRender === "function") requestRender();
    };
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof requestAnimationFrame !== "function") {
      apply(targetScale, targetPanX, targetPanY);
      projectLinesRememberView(true);
      return true;
    }
    const run = projectLinesRun, startAt = performance.now(), duration = 260;
    const step = now => {
      if (projectLinesRun !== run || state.drawing || state.navigationLocked || state.widgetGesture) {
        projectLinesFocusAnim = 0;
        return;
      }
      const t = Math.min(1, Math.max(0, (now - startAt) / duration));
      const ease = 1 - Math.pow(1 - t, 3);
      apply(startScale + (targetScale - startScale) * ease, startPanX + (targetPanX - startPanX) * ease, startPanY + (targetPanY - startPanY) * ease);
      if (t < 1) projectLinesFocusAnim = requestAnimationFrame(step);
      else { projectLinesFocusAnim = 0; projectLinesRememberView(true); }
    };
    projectLinesFocusAnim = requestAnimationFrame(step);
    return true;
  }
  async function projectLinesTake(answer) {
    if (!answer || typeof answer !== "object") return 0;
    const widgets = Array.isArray(answer.widgets) ? answer.widgets : [];
    // A Widget you are moving or changing right now is left to you. Nothing is remembered about this answer,
    // so the next look brings the same drawings again: remembering them here would lose them for good.
    if (widgets.length && (state.widgetGesture || state.widgetEdit || state.pendingWidget)) return 0;
    if (typeof answer.sha === "string" && answer.sha) projectLinesRun.sha = answer.sha;
    if (typeof answer.contentSig === "string" && answer.contentSig) projectLinesRun.contentSig = answer.contentSig;
    if (typeof answer.widgetsSig === "string" && answer.widgetsSig) projectLinesRun.widgetsSig = answer.widgetsSig;
    if (answer.sources && typeof answer.sources === "object") {
      const extensions = snapshotExtensionObject(state.currentSnapshotManifestExtensions);
      state.currentSnapshotManifestExtensions = { ...extensions, "penecho.lines":{ ...(extensions["penecho.lines"] || {}), sources:answer.sources } };
    }
    if (!widgets.length) return 0;
    const run = projectLinesRun;
    await enableSnapshotWidgetPlugins(widgets);
    if (projectLinesRun !== run) return 0;
    let taken = 0;
    const addedBoxes = [], changedBoxes = [];
    for (const item of widgets) {
      const at = state.widgets.findIndex(widget => widget.id === item.id), had = at >= 0 ? state.widgets[at] : null;
      // What an agent redrew stays where you put it, at the size you gave it.
      const record = widgetRecord(had ? { ...item, x:had.x, y:had.y, w:had.w, h:had.h } : item);
      if (!record) continue;
      if (had) { unmountWidget(had); state.widgets[at] = record; } else state.widgets.push(record);
      const numbered = /^widget-(\d+)$/.exec(record.id);
      if (numbered) state.nextWidgetId = Math.max(state.nextWidgetId, Number(numbered[1]) + 1);
      if (pluginEnabled(record.pluginId)) mountWidget(record);
      const box = { x:record.x, y:record.y, w:record.w, h:record.h };
      changedBoxes.push(box);
      if (!had) addedBoxes.push(box);
      taken++;
    }
    if (taken) {
      if (!run.snapshotId) run.snapshotId = `lines-${Date.now()}`;
      if (typeof projectLinesCacheKey === "function" && projectLinesTarget?.project && projectLinesTarget?.source) {
        projectLinesCacheForget(projectLinesCacheKey(projectLinesTarget.project, projectLinesTarget.source));
      }
      if (typeof window !== "undefined") window.projectLinesWelcomeSync?.();
      requestRender();
      canvasDocumentsScheduleDraft(true);
      const targets = addedBoxes.length ? addedBoxes : changedBoxes;
      if (targets.length) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const b of targets) {
          if (![b.x, b.y, b.w, b.h].every(Number.isFinite)) continue;
          minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
          maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
        }
        if (maxX > minX && maxY > minY) {
          projectLinesFocusWidgets({ x:minX, y:minY, w:maxX - minX, h:maxY - minY }, { onlyIfOffscreen:true });
        }
      }
      setStatus(projectLinesZh() ? "AI 在这张画布上画了新内容。" : "AI drew on this Canvas.");
    }
    return taken;
  }
  // The part of the Canvas the person sees: the view, less what the line panel covers.
  function projectLinesSeenRect() {
    const { width, height } = canvasFitViewportSize(),
      x = Math.max(0, -state.panX / state.scale), y = Math.max(0, -state.panY / state.scale),
      right = Math.min(SIZE, (width - state.panX) / state.scale), bottom = Math.min(SIZE, (height - state.panY) / state.scale);
    return right > x && bottom > y ? { x, y, w:right - x, h:bottom - y } : null;
  }
  // An agent asked what the person sees (GET /api/draw?view=1): this view as a PNG, with Canvas coordinates on a grid.
  async function projectLinesSendView(id) {
    const run = projectLinesRun, target = projectLinesTarget;
    if (run.viewSent === id) return;
    run.viewSent = id;
    let body;
    try {
      const seen = projectLinesSeenRect();
      const shot = await canvasAgentCapture(seen ? { target:"region", region:seen, quality:"basic", coordinates:"grid" } : { target:"viewport", quality:"basic", coordinates:"grid" }, {});
      let png = shot.dataUrl;
      if (!/^data:image\/png;/.test(png)) {
        const image = new Image();
        image.src = png;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        canvas.getContext("2d").drawImage(image, 0, 0);
        png = canvas.toDataURL("image/png");
      }
      // Another Canvas was opened while this one was being captured: the picture may be of that one.
      if (projectLinesRun !== run || !run.ready) return;
      body = { path:target.source, id, png, region:shot.logicalRegion };
    } catch (error) {
      body = { path:target.source, id, error:String(error?.message || error).slice(0, 300) };
    }
    await projectLinesFetch(`/api/lines/projects/${encodeURIComponent(target.project)}/canvas/view`, { method:"POST", credentials:"same-origin", headers:{ accept:"application/json", "content-type":"application/json" }, body:JSON.stringify(body) }).catch(() => {});
  }
  function projectLinesBusyForReload() {
    return Boolean(
      state.drawing || state.widgetGesture || state.widgetEdit || state.pendingWidget ||
      state.imageGesture || state.selectionGesture || state.selection ||
      (state.textEditors && state.textEditors.size) ||
      canvasDocuments.switching ||
      (typeof snapshotLoadInProgress !== "undefined" && snapshotLoadInProgress) ||
      (typeof snapshotSaveInProgress !== "undefined" && snapshotSaveInProgress) ||
      (typeof canvasAgent !== "undefined" && (canvasAgent.running || canvasAgent.requestPending))
    );
  }
  function projectLinesUnionBoxes(boxes) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of boxes) {
      if (!b || ![b.x, b.y, b.w, b.h].every(Number.isFinite) || b.w <= 0 || b.h <= 0) continue;
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
    }
    return maxX > minX && maxY > minY ? { x:minX, y:minY, w:maxX - minX, h:maxY - minY } : null;
  }
  // The panel just opened over the Canvas. A view still on its way was aimed at the whole window: it is aimed again.
  function projectLinesKeepClearOfPanel() {
    if (!projectLinesFocusAnim) return keepCanvasContentsClearOfPanel();
    projectLinesCancelFocus();
    return projectLinesFocusWidgets(projectLinesFocusBox, { onlyIfOffscreen:true });
  }
  function projectLinesContentBounds() {
    if (typeof canvasContentsBounds === "function") {
      const tight = canvasContentsBounds();
      if (tight && tight.w > 0 && tight.h > 0) return tight;
    }
    const boxes = [];
    const tileStep = typeof TILE === "number" && TILE > 0 ? TILE : 512;
    if (typeof tiles !== "undefined" && tiles && typeof tiles.keys === "function") {
      for (const k of tiles.keys()) {
        const m = /^(\d+),(\d+)$/.exec(String(k));
        if (m) boxes.push({ x:+m[1] * tileStep, y:+m[2] * tileStep, w:tileStep, h:tileStep });
      }
    }
    for (const list of [state.widgets, state.textBoxes, state.images]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if ([item?.x, item?.y, item?.w, item?.h].every(Number.isFinite) && item.w > 0 && item.h > 0) {
          boxes.push({ x:item.x, y:item.y, w:item.w, h:item.h });
        }
      }
    }
    return projectLinesUnionBoxes(boxes);
  }
  function projectLinesCaptureContentState() {
    const doc = canvasDocuments.records.get(projectLinesRun.documentId);
    const tileSizes = new Map();
    const baseEntries = projectLinesRun.baseStored?.tileEntries || doc?.stored?.tileEntries || [];
    for (const entry of baseEntries) {
      if (entry?.k) tileSizes.set(entry.k, entry.blob?.size || 0);
    }
    const tileKeys = typeof tiles !== "undefined" && tiles && typeof tiles.keys === "function" ? new Set(tiles.keys()) : new Set();
    const widgets = new Map((Array.isArray(state.widgets) ? state.widgets : []).map(w => [w.id, `${w.x},${w.y},${w.w},${w.h},${w.html?.length || 0}`]));
    const textBoxes = new Map((Array.isArray(state.textBoxes) ? state.textBoxes : []).map(tb => [tb.id, `${tb.x},${tb.y},${tb.w},${tb.h},${tb.text || ""}`]));
    const images = new Map((Array.isArray(state.images) ? state.images : []).map(im => [im.id, `${im.x},${im.y},${im.w},${im.h}`]));
    return { wasBlank:projectLinesBlank(), tileKeys, tileSizes, widgets, textBoxes, images };
  }
  function projectLinesDiffFocusBox(before, remoteTileEntries = []) {
    if (before.wasBlank) return projectLinesContentBounds();
    const boxes = [];
    const tileStep = typeof TILE === "number" && TILE > 0 ? TILE : 512;
    const changedTileKeys = new Set();
    for (const entry of remoteTileEntries || []) {
      if (!entry?.k) continue;
      const size = entry.blob?.size || 0;
      if (!before.tileKeys.has(entry.k) || (before.tileSizes.has(entry.k) && before.tileSizes.get(entry.k) !== size)) {
        changedTileKeys.add(entry.k);
      }
    }
    if (typeof tiles !== "undefined" && tiles && typeof tiles.keys === "function") {
      for (const k of tiles.keys()) {
        if (!before.tileKeys.has(k)) changedTileKeys.add(k);
      }
    }
    for (const k of changedTileKeys) {
      const m = /^(\d+),(\d+)$/.exec(String(k));
      if (!m) continue;
      const rect = { x:+m[1] * tileStep, y:+m[2] * tileStep, w:tileStep, h:tileStep };
      const tight = typeof visibleInkBounds === "function" ? visibleInkBounds(rect) : null;
      boxes.push(tight && tight.w > 0 && tight.h > 0 ? tight : rect);
    }
    for (const w of Array.isArray(state.widgets) ? state.widgets : []) {
      const sig = `${w.x},${w.y},${w.w},${w.h},${w.html?.length || 0}`;
      if (before.widgets.get(w.id) !== sig) boxes.push({ x:w.x, y:w.y, w:w.w, h:w.h });
    }
    for (const tb of Array.isArray(state.textBoxes) ? state.textBoxes : []) {
      const sig = `${tb.x},${tb.y},${tb.w},${tb.h},${tb.text || ""}`;
      if (before.textBoxes.get(tb.id) !== sig) boxes.push({ x:tb.x, y:tb.y, w:tb.w, h:tb.h });
    }
    for (const im of Array.isArray(state.images) ? state.images : []) {
      const sig = `${im.x},${im.y},${im.w},${im.h}`;
      if (before.images.get(im.id) !== sig) boxes.push({ x:im.x, y:im.y, w:im.w, h:im.h });
    }
    return projectLinesUnionBoxes(boxes);
  }
