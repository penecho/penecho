// Crossing out, notes and what else ink can mean.
  // Capture cancellation geometry at pen-up for the independent Delete offer.
  function assistDeletionMarks(record, group = null) {
    const pen = window.PENECHO_PEN_INTEL, marks = group ? [...group] : [record], strokes = smartSuggest.strokes,
      index = strokes.indexOf(record), shape = pen.deletionMarkShape(record.points, record.size);
    // Only consecutive, nearby command marks can share a target. Ordinary
    // writing, another row, Undo and a long pause break the group.
    for (let i = group ? -1 : index - 1; i >= 0; i--) {
      const previous = strokes[i], last = marks[0], previousShape = pen.deletionMarkShape(previous.points, previous.size),
        span = Math.min(record.box.w, previous.box.w), pad = Math.max(record.size * 6, previous.size * 6, span * 0.12),
        sharedWidth = Math.min(record.box.x + record.box.w, previous.box.x + previous.box.w) - Math.max(record.box.x, previous.box.x);
      if (previous.exact || previous.inputConsumed || !state.history.includes(previous.historyEntry)
        || !previous.deletionGesture && !previous.deletionProbe || !previousShape
        || (shape !== "strike" || previousShape !== "strike") && !previous.deletionGesture
        || last.at - previous.at < 0 || last.at - (last.durationMs || 0) - previous.at > pen.GESTURE_FOLLOW_MS * 1.6
        || sharedWidth < span * 0.5 || Math.abs(record.box.y + record.box.h / 2 - previous.box.y - previous.box.h / 2) > pad) break;
      marks.unshift(previous);
    }
    // Joining any member joins the entire earlier command, even when its
    // first line lies beyond the newest line's proximity band.
    const byId = new Map(strokes.map(item => [item.id, item])), ids = new Set(marks.map(item => item.id));
    for (let i = 0; i < marks.length; i++) {
      if (marks[i] === record) continue;
      for (const id of marks[i].deletionMarkIds || []) {
        const previous = byId.get(id);
        if (previous && id < record.id && !ids.has(id)) { marks.push(previous); ids.add(id); }
      }
    }
    return marks.sort((a, b) => a.id - b.id);
  }
  function assistDetectDeletion(record) {
    const pen = window.PENECHO_PEN_INTEL;
    if (!pen || record.exact || !pen.deletionMarkShape(record.points, record.size)) return null;
    const marks = assistDeletionMarks(record), markIds = new Set(marks.map(item => item.id)),
      older = smartSuggest.strokes.filter(item => !markIds.has(item.id) && state.history.includes(item.historyEntry)),
      rowPad = Math.max(record.size * 5, 24 / Math.max(0.03, state.scale)),
      row = { x:record.box.x, y:record.box.y - rowPad, w:record.box.w, h:record.box.h + rowPad * 2 },
      widgetPad = Math.min(rowPad, record.box.w * 0.2),
      widgetRow = { ...row, y:record.box.y - widgetPad, h:record.box.h + widgetPad * 2 },
      contentBoxes = [
        ...older.map(item => ({ ...item.box, at:item.at, stroke:true })),
        // The text can be anywhere in a Widget, including near its top edge.
        // The full Widget's middle band is not the crossed text row.
        ...(state.widgets || []).map(widget => intersection(widgetBox(widget), widgetRow)).filter(Boolean),
        ...(state.textBoxes || []).map(textBoxBox),
      ],
      candidate = pen.classifyGestureStroke(record.points, { size:record.size, now:record.at, strokes:older, contentBoxes, tolerance:4 / Math.max(0.03, state.scale) });
    // Even after a pause, crossing a known cancellation crosses its original
    // content target. The earlier command line cannot replace that target.
    if (["strike", "scribble"].includes(candidate?.shape)) {
      for (const previous of older) if (candidate.strokeIds?.includes(previous.id) && ["strike", "scribble"].includes(previous.deletionGesture?.shape)) {
        marks.push(previous);
        markIds.add(previous.id);
      }
      marks.splice(0, marks.length, ...assistDeletionMarks(record, marks));
      for (const mark of marks) markIds.add(mark.id);
    }
    record.deletionMarkIds = [...markIds];
    const candidates = [...marks.slice(0, -1).map(item => item.deletionGesture), candidate].filter(item => ["strike", "scribble"].includes(item?.shape));
    if (candidates.length) return { ...candidates.at(-1),
      confidence:Math.max(...candidates.map(item => item.confidence)),
      target:candidates.reduce((box, item) => assistUnion(box, item.target), null),
      strokeIds:[...new Set(candidates.flatMap(item => item.strokeIds || []))].filter(id => !markIds.has(id)),
      masks:[...new Set(candidates.flatMap(item => [item.mask, ...item.masks || []].filter(Boolean)))],
    };
    // Use the pre-mark raster, not the mark's own ink or two unrelated density
    // bands. A fraction bar has no crossed component. A clipped divider is not
    // a whole letter. Keep the same pause rule as vector recognition.
    if (typeof schedulePenRasterDeletion !== "function" || older.some(item => record.at - item.at < pen.GESTURE_PAUSE_MS && intersection(row, item.box))) return null;
    const pad = Math.max(rowPad, record.box.w * 0.7);
    record.deletionProbe = true;
    schedulePenRasterDeletion(record, pen.inflate(marks.reduce((box, item) => assistUnion(box, item.box), null), rowPad, pad), marks);
    return null;
  }
  function assistDeletionDetails(target) {
    if (target.selection || !target.strokes?.at(-1)?.deletionGesture) return null;
    const marks = SMART_SUGGEST.recentStrokeUnit(target.strokes).filter(record => record.deletionGesture),
      markBox = marks.reduce((box, record) => assistUnion(box, record.box), null),
      box = marks.reduce((box, record) => assistUnion(box, record.deletionGesture.target), markBox);
    return { marks, markBox, box };
  }

  function assistWidgetRefineTarget(cluster) {
    if (!cluster || cluster.selection || cluster.result || cluster.followUp) return null;
    const strokes = (cluster.strokes || []).filter(record => !record.inputConsumed && record.id > smartSuggest.consumedStrokeId && state.history.includes(record.historyEntry)),
      widgets = (state.widgets || []).filter(widget => widget.shell && widget.renderActive !== false && !widget.pending && !widget.hiddenForReplacement);
    for (const record of strokes.slice().reverse()) {
      for (const widget of widgets.slice().reverse()) {
        if (!SMART_SUGGEST.strokeTouchesBox(record, widgetBox(widget))) continue;
        const marks = strokes.filter(item => SMART_SUGGEST.strokeTouchesBox(item, widgetBox(widget)));
        return { widget, widgetId:widget.id, documentId:canvasDocumentsCurrent().id, strokes:marks,
          box:marks.reduce((box, item) => assistUnion(box, item.box), null) };
      }
    }
    return null;
  }
  function assistWidgetRefineTargetValid(target) {
    const widget = target?.widget;
    return Boolean(widget && target.documentId === canvasDocumentsCurrent().id && state.widgets.includes(widget)
      && widget.shell && widget.renderActive !== false && !widget.pending && !widget.hiddenForReplacement
      && state.dirty && target.strokes?.length && target.strokes.every(record => !record.inputConsumed
        && record.id > smartSuggest.consumedStrokeId && state.history.includes(record.historyEntry))
      && target.strokes.some(record => SMART_SUGGEST.strokeTouchesBox(record, widgetBox(widget))));
  }
  function assistWidgetRefineContext(target, region) {
    if (!target || !region) return null;
    const box = intersection(widgetBox(target.widget), region);
    if (!box) return null;
    return { id:String(target.widgetId).slice(0, 128), title:String(target.widget.title || "").slice(0, 160),
      type:String(target.widget.widgetType || "html_widget").slice(0, 48),
      box:{ x:(box.x - region.x) / region.w, y:(box.y - region.y) / region.h, w:box.w / region.w, h:box.h / region.h } };
  }
  function executeAssistWidgetRefinement(target) {
    if (!assistWidgetRefineTargetValid(target) || state.drawing || state.selection || state.viewMode || state.pending || state.pendingWidget || state.pendingWidgetReplacement) return false;
    // Keep the marks dirty until the existing replacement request succeeds.
    if (typeof clearPenGesture === "function") clearPenGesture("widget-refine");
    if (typeof cancelPenRasterDeletion === "function") cancelPenRasterDeletion();
    if (typeof dismissPenGestureOffer === "function") dismissPenGestureOffer("widget-refine", false);
    if (typeof dismissWidgetInkRefineOffer === "function") dismissWidgetInkRefineOffer("accepted");
    hideAssist("widget-refine");
    return requestWidgetRefinement(target.widget, "nearby-dirty", { actionId:"apply_marks" });
  }
  // Stroke cues for the instant order, cached per cluster.
  function assistInkCues(cluster) {
    if (!cluster || cluster.selection || cluster.result) return null;
    if (smartSuggest.cuesKey !== cluster.key) {
      smartSuggest.cuesKey = cluster.key;
      try { smartSuggest.cues = SMART_SUGGEST.inkCues?.(cluster.strokes) || null; } catch { smartSuggest.cues = null; }
    }
    return smartSuggest.cues;
  }
  function assistInstantBucket(cluster) {
    if (!cluster || cluster.selection || cluster.result || !cluster.strokes?.length) return "";
    try { return SMART_SUGGEST.localPredict(assistLocalFeatures(cluster, assistAnalyze(cluster))).bucket || ""; } catch { return ""; }
  }
  function assistLearnInstant(cluster, distribution, weight) {
    const bucket = assistInstantBucket(cluster);
    if (!bucket || !SMART_SUGGEST.learnInstantPrior) return;
    smartSuggest.instantPrior = SMART_SUGGEST.learnInstantPrior(smartSuggest.instantPrior, bucket, distribution, { weight });
    try { localStorage.setItem(SMART_SUGGEST_PRIOR_KEY, JSON.stringify(smartSuggest.instantPrior)); } catch {}
  }
  // A confident PenEchoLLM ranking teaches the instant order for similar ink.
  function assistLearnInstantRanking(cluster, answers) {
    const actions = SMART_SUGGEST.instantRankingEvidence(answers);
    if (actions) assistLearnInstant(cluster, actions, 1);
  }
  // The user's own tap on ordinary ink counts twice as much as a ranking.
  function assistLearnInstantTap(id, target) {
    // Example canvases highlight a chosen action; those taps are not preferences.
    if (!id || !target || target.selection || target.followUp || target.accept || target.deletion || target.widgetRefine || target.example) return;
    const cluster = smartSuggestCluster();
    if (!cluster || cluster.selection || cluster.result || cluster.strokes?.at(-1)?.id !== target.strokes?.at(-1)?.id) return;
    assistLearnInstant(cluster, { [id]:1 }, 2);
  }
  // Reuse command-loop geometry without depending on the Gestures setting.
  // A loop must contain prior content; its own boundary is not a note target.
  function assistNoteScope(cluster) {
    const key = `${canvasDocumentsCurrent().id}:${cluster.key}:${state.userRevision}`;
    if (smartSuggest.noteScopeKey === key) return smartSuggest.noteScope;
    let scope = null;
    if (cluster.selection) {
      const path = selectionPathFor(cluster.selection), inside = box => path?.length >= 3 && SELECT.pointInPolygon({ x:box.x + box.w / 2, y:box.y + box.h / 2 }, path),
        texts = cluster.selection.regionOnly ? (state.textBoxes || []).filter(item => inside(textBoxBox(item))) : (cluster.selection.objects || []).filter(object => object.kind === "textBoxes").map(object => object.item),
        text = texts.map(item => String(item.text || "")).join("\n"),
        strokes = smartSuggest.strokes.filter(stroke => state.history.includes(stroke.historyEntry) && inside(stroke.box)),
        rows = SMART_SUGGEST.estimateRows(strokes.map(stroke => stroke.box));
      if (text.trim().length >= 80 || text.trim().length >= 40 && text.split(/\n/).filter(line => line.trim()).length >= 3 || strokes.length >= 24 && rows >= 3) scope = { kind:"large_text", path, box:{ ...cluster.box } };
    } else if (!cluster.result && typeof PEN_INTEL !== "undefined" && PEN_INTEL) {
      const newest = cluster.strokes?.at(-1);
      for (const stroke of [...(cluster.strokes || [])].reverse()) {
        // Raster ink includes strokes drawn after an earlier loop (a face drawn
        // before its eyes, or the next body segment), which that loop does not
        // enclose. Only the newest stroke may count raster ink as prior content.
        const excluded = new Set(smartSuggest.strokes.filter(item => item.id >= stroke.id).map(item => item.id)),
          loop = PEN_INTEL.classifyGestureStroke(stroke.points, { size:stroke.size, contentBoxes:penGestureContentBoxes(excluded), strokes:penGestureStrokes(excluded), probe:stroke === newest ? penIntelInkDensity : () => 0, now:stroke.at, pauseMs:0 });
        if (loop?.shape === "enclosure") { scope = { kind:"enclosed", path:stroke.points.map(point => ({ x:point.x, y:point.y })), box:{ ...loop.box } }; break; }
      }
    }
    smartSuggest.noteScopeKey = key;
    return smartSuggest.noteScope = scope;
  }
  function assistLocalFeatures(cluster, analysis) {
    const notePriority = Boolean(assistNoteScope(cluster));
    if (cluster.selection) {
      let objects = 0;
      try {
        const path = selectionPathFor(cluster.selection);
        objects = [...(state.widgets || []).map(widgetBox), ...(state.images || []).map(imageBox), ...(state.textBoxes || []).map(textBoxBox)]
          .filter(box => path?.length >= 3 && SELECT.pointInPolygon({ x:box.x + box.w / 2, y:box.y + box.h / 2 }, path)).length;
      } catch {}
      return { aspect:cluster.box.h ? cluster.box.w / cluster.box.h : 1, selection:true, objects, notePriority };
    }
    const older = cluster.strokes.filter(stroke => !cluster.recentIds.has(stroke.id)),
      olderBottom = older.length ? Math.max(...older.map(stroke => stroke.box.y + stroke.box.h)) : -Infinity,
      newTop = Math.min(...cluster.strokes.filter(stroke => cluster.recentIds.has(stroke.id)).map(stroke => stroke.box.y));
    return {
      notePriority,
      widgetRefine:Boolean(assistWidgetRefineTarget(cluster)),
      deletionMark:Boolean(assistDeletionDetails(cluster)),
      strokes:cluster.strokes.length,
      rows:SMART_SUGGEST.estimateRows(cluster.strokes.map(stroke => stroke.box)),
      aspect:cluster.box.h ? cluster.box.w / cluster.box.h : 1,
      shapes:analysis.shapes ? analysis.counts : null,
      newBelow:older.length > 0 && newTop >= olderBottom - Math.max(8, cluster.newBox.h * 0.2),
      cues:assistInkCues(cluster),
      learned:smartSuggest.instantPrior,
      typedText:state.latestTypedInput?.text || "",
      profile:smartSuggest.profile,
      motionCue:SMART_SUGGEST.motionCues?.(cluster.strokes) || null,
    };
  }

  function smartSuggestReopenedInk(cluster = null) {
    const bar = smartSuggest.bar;
    return Boolean(bar?.mode === "suggest" && bar.reopenedKey && bar.reopenedKey === (cluster || smartSuggestCluster())?.key);
  }
  function smartSuggestBlocked({ recoverAvailability = false } = {}) {
    const selected = smartSuggest.selection && smartSuggest.selection === state.selection && state.selection.phase === "active",
      result = smartSuggestResultCluster(),
      remote = smartSuggestRemote() || recoverAvailability && smartSuggest.enabled && smartSuggestActive() && !suggestionAccessBlocked();
    return !remote || state.drawing || !result && (state.activeAI || state.pending) || state.selectionGesture || state.selection && !selected
      || !selected && !result && (!smartSuggestInputModeAllowed() || smartSuggestObjectEditing()) || state.viewMode || document.visibilityState === "hidden"
      || performance.now() < smartSuggest.pausedUntil
      || (!selected && typeof penGesturePending === "function" && penGesturePending())
      || (!selected && typeof penDeleteOfferVisible === "function" && penDeleteOfferVisible());
  }
