// Noticing that a drawing is finished.
  function smartSuggestDrawingStarted(drawing) {
    if (typeof dismissWidgetInkRefineOffer === "function") dismissWidgetInkRefineOffer("new-input");
    if (typeof cancelPenRasterDeletion === "function") cancelPenRasterDeletion();
    if (typeof dismissPenGestureOffer === "function") dismissPenGestureOffer("new-gesture", false);
    if (typeof penIntelSyncWriting === "function") penIntelSyncWriting();
    smartSuggestSyncDocument();
    if (smartSuggest.bar) smartSuggest.bar.reopenedKey = null;
    if (drawing && !drawing.erase) {
      drawing.smartSuggestStartedAt = performance.now();
      // No entry point may start an ink request until a new pen-up sets its deadline.
      smartSuggest.inkReadyAt = Infinity;
    }
    if (typeof penIntel === "object" && penIntel.gesture) {
      if (drawing?.erase || penIntel.gesture.resolving) clearPenGesture("continued-input");
      else clearTimeout(penIntel.gesture.timer);
    }
    clearTimeout(smartSuggest.timer);
    smartSuggest.timer = 0;
    clearTimeout(smartSuggest.localTimer);
    smartSuggest.localTimer = 0;
    clearTimeout(smartSuggest.holdTimer);
    smartSuggest.holdTimer = 0;
    clearTimeout(smartSuggest.reopenHoverTimer);
    smartSuggest.reopenHoverTimer = 0;
    // Detach immediately so the next pause never waits for an aborted fetch.
    // A response that wins the cancellation race remains a useful default.
    const request = smartSuggest.request;
    if (request) request.interrupted = true;
    smartSuggest.controller?.abort();
    smartSuggest.controller = null;
    smartSuggest.request = null;
    smartSuggest.rerun = false;
    smartSuggest.sequence++;
    if (request) {
      smartSuggest.lastKey = "";
      smartSuggest.status = { key:request.key, state:"cancelled" };
    }
    if (drawing) drawing.smartHold = { x:drawing.start?.x, y:drawing.start?.y, sampleCount:0, fit:null };
    const bar = smartSuggest.bar;
    if (bar) {
      bar.hovered = false;
      bar.deferred = null;
      assistSyncWriting(bar);
    }
  }
  function smartSuggestDrawingMoved(drawing) {
    // Hold-to-snap is local and instant; it follows the setting even without PenEchoLLM.
    if (!SMART_SUGGEST || !smartSuggestLayer || !smartSuggest.enabled) return;
    if (!drawing || drawing.erase || !drawing.smartHold) return;
    const hold = drawing.smartHold, last = drawing.last,
      scale = Math.max(0.03, state.scale),
      tolerance = (hold.fit ? SMART_SUGGEST_SNAP_SLOP_PX : SMART_SUGGEST_HOLD_SLOP_PX) / scale;
    // Keep a fixed pause anchor: repeated tremor must neither restart the timer
    // nor walk a recognized shape's endpoint away from its original position.
    if (!last || Number.isFinite(hold.x) && Math.hypot(last.x - hold.x, last.y - hold.y) <= tolerance) return;
    hold.x = last.x;
    hold.y = last.y;
    hold.sampleCount = drawing.samples.length;
    if (hold.fit) {
      hold.fit = null;
      if (smartSuggest.bar?.mode === "hold") hideAssist("hold-moved");
    }
    clearTimeout(smartSuggest.holdTimer);
    smartSuggest.holdTimer = setTimeout(() => {
      smartSuggest.holdTimer = 0;
      if (state.drawing !== drawing || !smartSuggest.enabled) return;
      // Fit the stroke at the pause anchor, excluding the stationary tail.
      // Sparse pointer streams still contain valid lines and polygon corners.
      const fit = SMART_SUGGEST.fitStroke(drawing.samples.slice(0, hold.sampleCount).map(sample => sample.point));
      if (fit && Math.hypot(fit.bounds.w, fit.bounds.h) * scale < 12) return;
      if (!fit) return;
      hold.fit = fit;
      showSmartHoldPreview(drawing, fit);
    }, SMART_SUGGEST_HOLD_MS);
  }
  function smartSuggestDrawingFinished(drawing) {
    smartSuggestSyncDocument();
    clearTimeout(smartSuggest.holdTimer);
    smartSuggest.holdTimer = 0;
    clearTimeout(smartSuggest.reopenHoverTimer);
    smartSuggest.reopenHoverTimer = 0;
    if (!drawing || !SMART_SUGGEST) return;
    if (drawing.erase) { smartSuggest.strokes = []; smartSuggest.writingMs = 0; smartSuggest.localReadyAt = 0; smartSuggest.inkReadyAt = 0; smartSuggest.lastKey = ""; smartSuggest.jev = null; cancelSmartSuggest("erased"); if (typeof refreshDirtyHistoryAfter === "function") refreshDirtyHistoryAfter(); return; }
    if (!drawing.samples?.length) return;
    const now = performance.now(), durationMs = Number.isFinite(drawing.smartSuggestStartedAt) ? Math.max(0, now - drawing.smartSuggestStartedAt) : 0;
    // Two clock reads per stroke, one addition: independent of zoom and sample count.
    smartSuggest.writingMs += durationMs;
    const points = drawing.samples.map(sample => ({ x:sample.point.x, y:sample.point.y })),
      size = drawing.samples.at(-1)?.size || drawing.size || state.pen,
      record = { id:smartSuggest.nextStrokeId++, points, size, color:drawing.color || state.inkColor, box:{ ...drawing.bbox }, at:now, durationMs, historyEntry:state.history.at(-1) };
    smartSuggestRecordStroke(record);
    record.deletionGesture = assistDetectDeletion(record);
    smartSuggest.localReadyAt = now + ASSIST_LOCAL_DELAY_MS;
    smartSuggest.inkReadyAt = smartSuggest.localReadyAt + (smartSuggestWritingTier() === "short" ? SMART_SUGGEST_RANK_DELAY_MS : SMART_SUGGEST_CONTINUED_RANK_DELAY_MS);
    smartSuggestUseNextCandidate();
    const holdFit = smartSuggest.enabled ? drawing.smartHold?.fit : null;
    if (smartSuggest.bar?.mode === "hold") hideAssist("hold-released");
    if (holdFit) {
      applySmartShapeSnap([{ ...holdFit, strokes:[record] }]);
      smartSuggestRecent("hold-snapped " + holdFit.type);
      // The snapped stroke is exact now; keep it as context for diagram help,
      // but never offer to clean it up again.
      record.exact = true;
      record.deletionGesture = null;
    }
    // Gesture classification leaves local help and the Auto AI deadline independent.
    const widgetRefine = assistWidgetRefineTarget({ strokes:[record] });
    // A circle on a Widget is an annotation, not an Explain command that lifts
    // the circle away. Cancellation gestures retain their independent Delete.
    if ((!widgetRefine || record.deletionGesture) && typeof penIntelStrokeFinished === "function") penIntelStrokeFinished(record);
    else if (widgetRefine && typeof clearPenGesture === "function") clearPenGesture("widget-annotation");
    if (widgetRefine && typeof offerWidgetInkRefinement === "function") offerWidgetInkRefinement(widgetRefine);
    if (smartSuggest.bar?.mode === "working" && !state.activeAI && (typeof aiPreparation === "undefined" || !aiPreparation)) hideAssist("new-input");
    if (typeof refreshDirtyHistoryAfter === "function") refreshDirtyHistoryAfter();
    scheduleAssist();
  }
  function smartSuggestRecordStroke(record) {
    smartSuggest.strokes.push(record);
    if (smartSuggest.strokes.length > SMART_SUGGEST_MAX_STROKES) smartSuggest.strokes.splice(0, smartSuggest.strokes.length - SMART_SUGGEST_MAX_STROKES);
    const entry = record.historyEntry;
    if (entry?.dirtyAfter?.suggest) entry.dirtyAfter.suggest = captureDirtyHistorySuggest();
  }
  // User-created text and images are pending input even without vector ink.
  // Read the dirty object sets; loading a document or producing AI output does
  // not populate these sets and must not start another automatic request.
  function smartSuggestObjectInput() {
    const objects = [];
    for (const [kind, items, ids, boxFor] of [["image", state.images, state.dirtyImageIds, imageBox], ["text", state.textBoxes, state.dirtyTextBoxIds, textBoxBox]]) {
      for (const item of items || []) if (ids?.has(item.id)) {
        const box = boxFor(item), key = JSON.stringify([kind, item.id, box.x, box.y, box.w, box.h, item.text]);
        objects.push({ kind, item, box:{ ...box }, key });
      }
    }
    return { objects, objectKey:objects.map(object => object.key).join("|"), box:objects.reduce((box, object) => unionLocalBounds(box, object.box), null) };
  }
  function smartSuggestObjectsChanged() {
    smartSuggestSyncDocument();
    cancelSmartSuggest("manual-input");
    smartSuggest.lastKey = "";
    smartSuggest.dismissedObjectKey = "";
    smartSuggest.jev = null;
    const now = performance.now();
    smartSuggest.localReadyAt = now + ASSIST_LOCAL_DELAY_MS;
    smartSuggest.inkReadyAt = smartSuggest.localReadyAt + SMART_SUGGEST_RANK_DELAY_MS;
    scheduleAssist();
  }
  function smartSuggestObjectEditing() {
    return Boolean(state.imageEdit || state.imageGesture || state.imageImporting || state.textEditors?.size);
  }
  function smartSuggestInputModeAllowed() {
    return state.mode === "pen" || state.mode === "hand" && smartSuggestReopenedInk()
      || ["select", "hand"].includes(state.mode) && Boolean(smartSuggestObjectInput().objects.length);
  }
  function smartSuggestInputConsumed(strokeId) {
    smartSuggest.consumedStrokeId = Math.max(smartSuggest.consumedStrokeId, strokeId || 0);
    if ((smartSuggest.strokes.at(-1)?.id || 0) > (strokeId || 0)) return;
    smartSuggest.writingMs = 0;
    smartSuggest.nextCandidate = null;
    smartSuggest.inkEpoch++;
    smartSuggest.localReadyAt = 0;
    smartSuggest.inkReadyAt = 0;
    // Keeping a draft consumes its input, not the verdict for unchanged output.
    if (smartSuggestResultCluster()) return;
    smartSuggest.jev = null;
    smartSuggest.lastKey = "";
    clearTimeout(smartSuggest.timer);
    smartSuggest.timer = 0;
    smartSuggest.controller?.abort();
    smartSuggest.controller = null;
    smartSuggest.request = null;
    smartSuggest.rerun = false;
    smartSuggest.sequence++;
  }
  function scheduleAssist() {
    clearTimeout(smartSuggest.localTimer);
    smartSuggest.localTimer = 0;
    if (!smartSuggestActive()) return;
    if (state.drawing) return;
    const showLocal = () => {
      smartSuggest.localTimer = 0;
      if (!smartSuggestActive() || state.drawing) return;
      const remaining = smartSuggest.selection ? 0 : smartSuggest.localReadyAt - performance.now();
      // Browser timers may fire just before a fractional deadline. Keep the
      // local display scheduled instead of waiting for a model reply to refresh.
      if (remaining > 0) {
        smartSuggest.localTimer = setTimeout(showLocal, Math.ceil(remaining));
        return;
      }
      const moveAgo = performance.now() - (state.lastCanvasPointerMoveAt || 0);
      if (!smartSuggest.selection && state.lastCanvasPointerMoveAt && moveAgo >= 0 && moveAgo < 300) {
        smartSuggest.localTimer = setTimeout(showLocal, Math.ceil(300 - moveAgo));
        return;
      }
      assistRefresh("local");
    };
    smartSuggest.localTimer = setTimeout(showLocal, smartSuggest.selection ? 0 : Math.max(0, Math.ceil(smartSuggest.localReadyAt - performance.now())));
    scheduleSmartSuggest();
  }
  function scheduleSmartSuggest(delay = null) {
    clearTimeout(smartSuggest.timer);
    smartSuggest.timer = 0;
    if (!smartSuggest.enabled || !smartSuggestActive() || suggestionAccessBlocked() || state.drawing) return;
    const cluster = smartSuggestCluster();
    // New input gets its own attempt instead of inheriting an older failure's
    // inference delay. Explicit rate limits still apply across inputs.
    if (cluster && cluster.key !== smartSuggest.retryKey && !/^(rate_limited|http-429)$/.test(smartSuggest.status?.reason || "")) {
      smartSuggest.failures = 0;
      smartSuggest.pausedUntil = 0;
    }
    const inkDelay = smartSuggest.selection || smartSuggestResultCluster() || smartSuggestReopenedInk() ? 0 : smartSuggest.inkReadyAt - performance.now();
    smartSuggest.timer = setTimeout(() => {
      smartSuggest.timer = 0;
      runSmartSuggest().catch(error => debug("smart-suggest-error", { error:String(error?.message || error).slice(0, 160) })).finally(() => assistRefreshRank());
    }, Math.max(delay ?? (smartSuggest.inkReadyAt && !smartSuggest.selection && !smartSuggestResultCluster() ? 0 : ASSIST_LOCAL_DELAY_MS), inkDelay, smartSuggest.pausedUntil - performance.now()));
    assistRefreshRank();
  }
  function resumeSmartSuggest() {
    if (!smartSuggest.deferred || smartSuggestBlocked()) return;
    smartSuggest.deferred = false;
    scheduleSmartSuggest(0);
  }
  function cancelSmartSuggest(reason) {
    if (typeof dismissWidgetInkRefineOffer === "function") dismissWidgetInkRefineOffer(reason);
    clearTimeout(smartSuggest.timer);
    smartSuggest.timer = 0;
    clearTimeout(smartSuggest.localTimer);
    smartSuggest.localTimer = 0;
    clearTimeout(smartSuggest.holdTimer);
    smartSuggest.holdTimer = 0;
    clearTimeout(smartSuggest.reopenHoverTimer);
    smartSuggest.reopenHoverTimer = 0;
    smartSuggest.controller?.abort();
    smartSuggest.controller = null;
    smartSuggest.request = null;
    smartSuggest.nextCandidate = null;
    smartSuggest.inkEpoch++;
    smartSuggest.rerun = false;
    smartSuggest.deferred = false;
    smartSuggest.sequence++;
    hideAssist(reason);
  }

  function syncSelectionSuggestions() {
    smartSuggestSyncDocument();
    const selection = !state.viewMode && state.selection?.phase === "active" ? state.selection : null,
      key = selection ? `${selection.box.x},${selection.box.y},${selection.box.w},${selection.box.h},${selection.color},${Boolean(state.selectionGesture)}` : "";
    if (smartSuggest.selection === selection && smartSuggest.selectionKey === key) {
      if (selection && !smartSuggest.bar && !state.selectionGesture && !selectionAIBusy(selection)) assistRefresh("selection-controls");
      return;
    }
    const previous = smartSuggest.selection;
    if (previous !== selection) smartSuggest.dismissedSelection = null;
    smartSuggest.selection = selection;
    smartSuggest.selectionKey = key;
    smartSuggest.selectionVersion++;
    if (!selection && !previous) return;
    const selectionResultBar = !selection && previous && state.pending?.selection === previous
      && smartSuggest.bar?.target?.selection === previous
      && ["working", "result"].includes(smartSuggest.bar.mode) ? smartSuggest.bar : null;
    cancelSmartSuggest("selection-changed");
    smartSuggest.jev = null;
    smartSuggest.lastKey = "";
    smartSuggest.retryKey = "";
    smartSuggest.retries = 0;
    if (selectionResultBar) {
      const target = { ...selectionResultBar.target, selection:null, selectionKey:null };
      renderAssist({ mode:"result", box:assistUnion(target.box, assistPendingBox()), target, action:selectionResultBar.action });
    }
    if (selection && !state.selectionGesture && smartSuggest.dismissedSelection !== selection) scheduleAssist();
  }
